package service

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/relaykit/dto"
)

// maxUpstreamBalanceSteps bounds the chained balance requests of one query,
// matching the model list and relay chain limits.
const maxUpstreamBalanceSteps = 32

// FetchUpstreamAccountBalance queries the balance hooks of one managed
// account, following chained requests, and records the result with a
// Beijing-day snapshot so the account page can show today's consumption.
// A 401 refreshes the account credential once and replays the query, the
// same way a relay request renews an expired token.
func FetchUpstreamAccountBalance(ctx context.Context, accountID int) error {
	account := model.CachedUpstreamAccount(accountID)
	if account == nil {
		stored, err := model.GetUpstreamAccountById(accountID)
		if err != nil {
			return err
		}
		account = stored
	}
	plugin, ok := jsplugin.DefaultRegistry.Get(account.Plugin)
	if !ok || !plugin.HasProviderHook("buildBalanceRequest") || !plugin.HasProviderHook("parseBalance") {
		return errors.New("this plugin does not report a balance")
	}

	credentialLine := account.Credential
	for attempt := 0; attempt < 2; attempt++ {
		credential, ok := jsplugin.ParseCredential(credentialLine)
		if !ok {
			return errors.New("the account holds no credential")
		}
		hookCtx := jsplugin.CredentialContext{
			BaseURL:    account.BaseUrl,
			Credential: credential.Data,
			Config:     json.RawMessage(account.PluginConfig),
		}
		fetcher := PluginFetcher(plugin, account.BaseUrl, account.Proxy, dto.ChannelSettings{Proxy: account.Proxy})

		req, err := plugin.CallBuildBalanceRequest(ctx, hookCtx)
		if err != nil {
			return err
		}
		unauthorized := false
		for step := 0; step <= maxUpstreamBalanceSteps; step++ {
			request, err := balanceFetchRequest(req, hookCtx, credential)
			if err != nil {
				return err
			}
			response, err := fetcher(ctx, request)
			if err != nil {
				return err
			}
			// The upstream rejected the token: stop this attempt and let the
			// outer loop refresh it rather than surfacing a raw 401.
			if response.Status == http.StatusUnauthorized {
				unauthorized = true
				break
			}
			headers := map[string]string{}
			for name, value := range response.Headers {
				headers[name] = value
			}
			parsed, err := plugin.CallParseBalance(ctx, hookCtx, req.State, jsplugin.UpstreamResponse{
				Status:  response.Status,
				Headers: headers,
				Body:    response.Body,
			})
			if err != nil {
				return err
			}
			if parsed.Next != nil {
				if step == maxUpstreamBalanceSteps {
					return errors.New("balance query chained too many requests")
				}
				if parsed.Next.Delay > 0 {
					select {
					case <-time.After(parsed.Next.Delay):
					case <-ctx.Done():
						return ctx.Err()
					}
				}
				req = *parsed.Next
				// parseBalance may carry chain state outside the next request;
				// the following hook reads ctx.state from it.
				if len(parsed.State) > 0 {
					req.State = parsed.State
				}
				continue
			}
			if applyErr := model.ApplyUpstreamBalance(account.Id, *parsed.Balance); applyErr != nil {
				return applyErr
			}
			healStaleNeedsLogin(account)
			return nil
		}
		if !unauthorized {
			return errors.New("balance query chained too many requests")
		}
		if attempt > 0 {
			return errors.New("balance query is still unauthorized after refreshing the credential")
		}
		refreshed, err := refreshUpstreamAccountLine(account, credential)
		if err != nil {
			return err
		}
		credentialLine = refreshed
	}
	return errors.New("balance query is still unauthorized after refreshing the credential")
}

// balanceFetchRequest maps a converted balance request onto the host's fetch:
// the credential headers and query are the transport auth, so the step adds
// only its own headers and body.
func balanceFetchRequest(req jsplugin.ConvertedRequest, hookCtx jsplugin.CredentialContext, credential *jsplugin.Credential) (jsplugin.FetchRequest, error) {
	request := jsplugin.FetchRequest{Method: "POST"}
	target := req.URL
	if target == "" && req.Path != "" {
		target = strings.TrimRight(hookCtx.BaseURL, "/") + req.Path
	}
	if target == "" {
		target = hookCtx.BaseURL
	}
	if target == "" {
		return request, errors.New("balance request has no address")
	}
	// The credential's static headers carry the transport auth (Authorization,
	// device ids, product identity) the same way a relay request does. A step
	// header may add a billing-only header but must not repeat a credential
	// one; the plugin already builds its steps with that rule.
	request.Headers = make(map[string]string, len(credential.Headers)+len(req.Headers))
	for name, value := range credential.Headers {
		request.Headers[name] = value
	}
	for name, value := range req.Headers {
		request.Headers[name] = value
	}
	// The credential's stored headers omit Content-Type; a JSON POST needs it.
	if len(req.Body) > 0 {
		hasContentType := false
		for name := range request.Headers {
			if strings.EqualFold(name, "Content-Type") {
				hasContentType = true
				break
			}
		}
		if !hasContentType {
			request.Headers["Content-Type"] = "application/json"
		}
	}
	if len(credential.Query) > 0 {
		parsed, err := url.Parse(target)
		if err != nil {
			return request, err
		}
		query := parsed.Query()
		for name, value := range credential.Query {
			query.Set(name, value)
		}
		parsed.RawQuery = query.Encode()
		target = parsed.String()
	}
	request.URL = target
	if req.Method != "" {
		request.Method = req.Method
	}
	if len(req.Body) > 0 {
		request.Body = string(req.Body)
	}
	return request, nil
}

// healStaleNeedsLogin clears a needs_login flag the stored credential has
// outgrown: a balance query that just succeeded proves the account still
// authenticates, so the flag and the auto-disable that came with it are
// reverted instead of waiting for a manual re-login. The refresh path refuses
// a needs_login account outright, which is why the flag used to be a dead end.
func healStaleNeedsLogin(account *model.UpstreamAccount) {
	current := model.CachedUpstreamAccount(account.Id)
	if current == nil || !current.NeedsLogin {
		return
	}
	updates := map[string]any{"needs_login": false}
	if current.Status == common.ChannelStatusAutoDisabled &&
		current.DisabledReason == model.ChannelStatusReasonPluginNeedsLogin {
		updates["status"] = common.ChannelStatusEnabled
		updates["disabled_reason"] = ""
		updates["disabled_time"] = int64(0)
	}
	if err := model.UpdateUpstreamAccountFields(account.Id, updates); err != nil {
		logger.LogWarn(context.Background(), common.LogText("upstream account needs-login heal failed: account=%d error=%v", account.Id, err))
		return
	}
	logger.LogInfo(context.Background(), common.LogText("upstream account self-healed from a successful balance query: account=%d", account.Id))
}

// beijingDay is the Beijing calendar date of a unix second.
func beijingDay(now time.Time) string {
	return now.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02")
}

// balanceRemain reads the remaining credits of a balance result: the first
// window's remainder, else the amount.
func balanceRemain(result jsplugin.BalanceResult) float64 {
	if len(result.Windows) > 0 {
		window := result.Windows[0]
		if window.Limit > 0 {
			return window.Limit - window.Used
		}
	}
	if result.Amount != nil {
		return *result.Amount
	}
	return 0
}
