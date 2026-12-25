package controller

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/service"

	"github.com/gin-gonic/gin"
)

const upstreamAccountExportFormat = "new-api-upstream-accounts"

type upstreamAccountExport struct {
	Plugin       string `json:"plugin"`
	AccountID    string `json:"account_id"`
	Label        string `json:"label"`
	Credential   string `json:"credential"`
	ExpiresAt    int64  `json:"expires_at"`
	NeedsLogin   bool   `json:"needs_login"`
	Status       int    `json:"status"`
	BaseURL      string `json:"base_url"`
	Proxy        string `json:"proxy"`
	PluginConfig string `json:"plugin_config,omitempty"`
	Bindings     []int  `json:"bindings"`
}

// ExportUpstreamAccounts downloads the account store: one row per account,
// with the channels it is bound to. Credentials are exported as their stored
// plugin line, so a re-import needs no vendor call.
func ExportUpstreamAccounts(c *gin.Context) {
	accounts, err := model.ListUpstreamAccounts()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	var bindings []*model.ChannelUpstreamAccount
	if err := model.DB.Order("channel_id, sort").Find(&bindings).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	byAccount := map[int][]int{}
	for _, binding := range bindings {
		byAccount[binding.AccountId] = append(byAccount[binding.AccountId], binding.ChannelId)
	}
	items := make([]upstreamAccountExport, 0, len(accounts))
	for _, account := range accounts {
		channels := byAccount[account.Id]
		if channels == nil {
			channels = []int{}
		}
		items = append(items, upstreamAccountExport{
			Plugin: account.Plugin, AccountID: account.AccountId, Label: account.Label,
			Credential: account.Credential, ExpiresAt: account.ExpiresAt, NeedsLogin: account.NeedsLogin,
			Status: account.Status, BaseURL: account.BaseUrl, Proxy: account.Proxy,
			PluginConfig: account.PluginConfig, Bindings: channels,
		})
	}
	document := gin.H{
		"format": upstreamAccountExportFormat, "version": 2,
		"exported_at": time.Now().Unix(), "accounts": items,
	}
	body, err := json.MarshalIndent(document, "", "  ")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.Header("Content-Disposition", `attachment; filename="upstream-accounts.json"`)
	c.Data(http.StatusOK, "application/json; charset=utf-8", body)
}

type upstreamAccountImport struct {
	Plugin       string          `json:"plugin"`
	AccountID    string          `json:"account_id"`
	Label        string          `json:"label"`
	Credential   json.RawMessage `json:"credential"`
	ExpiresAt    int64           `json:"expires_at"`
	NeedsLogin   bool            `json:"needs_login"`
	Status       int             `json:"status"`
	BaseURL      string          `json:"base_url"`
	Proxy        string          `json:"proxy"`
	PluginConfig string          `json:"plugin_config"`
	Bindings     []int           `json:"bindings"`
}

type upstreamImportResult struct {
	AccountID string `json:"account_id"`
	Plugin    string `json:"plugin"`
	OK        bool   `json:"ok"`
	Message   string `json:"message"`
}

// ImportUpstreamAccounts merges an account document into the store: this
// page's export, a WorkBuddy or Trae account export, a bare array, or a single
// account object. An existing account keeps its manual status.
func ImportUpstreamAccounts(c *gin.Context) {
	body, err := c.GetRawData()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	rows, err := importAccountRows(body)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if len(rows) == 0 {
		common.ApiError(c, common.NewMessage("The import document holds no account"))
		return
	}
	if len(rows) > 500 {
		common.ApiError(c, common.NewMessage("An import holds at most 500 accounts"))
		return
	}
	results := make([]upstreamImportResult, 0, len(rows))
	for _, raw := range rows {
		var row upstreamAccountImport
		_ = json.Unmarshal(raw, &row)
		pluginKey := row.Plugin
		credential := row.Credential
		if len(credential) == 0 {
			pluginKey = vendorAccountPlugin(raw)
			if pluginKey == "" {
				results = append(results, upstreamImportResult{OK: false, Message: "The row is neither this page's export nor a WorkBuddy/Trae account"})
				continue
			}
			line, err := vendorAccountLine(c.Request.Context(), pluginKey, raw, row)
			if err != nil {
				results = append(results, upstreamImportResult{Plugin: pluginKey, OK: false, Message: err.Error()})
				continue
			}
			credential = json.RawMessage(strconvQuote(line))
		}
		line, err := importCredentialLine(credential)
		if err != nil {
			results = append(results, upstreamImportResult{Plugin: pluginKey, OK: false, Message: err.Error()})
			continue
		}
		parsed, ok := jsplugin.ParseCredential(line)
		if !ok {
			results = append(results, upstreamImportResult{Plugin: pluginKey, OK: false, Message: "The row is not a plugin credential"})
			continue
		}
		row.Plugin = parsed.Plugin
		row.AccountID = parsed.AccountID
		defaultBaseURL := ""
		if plugin, ok := jsplugin.DefaultRegistry.Get(row.Plugin); ok {
			defaultBaseURL = plugin.Meta.BaseURL
		}
		if existing := model.CachedUpstreamAccountByKey(row.Plugin, row.AccountID); existing != nil {
			row.Status = existing.Status
			if row.BaseURL == "" {
				row.BaseURL = existing.BaseUrl
			}
			if row.Proxy == "" {
				row.Proxy = existing.Proxy
			}
			if row.PluginConfig == "" {
				row.PluginConfig = existing.PluginConfig
			}
		}
		if row.BaseURL == "" {
			row.BaseURL = defaultBaseURL
		}
		if row.Status == 0 {
			row.Status = common.ChannelStatusEnabled
		}
		account, err := model.SaveUpstreamAccount(&model.UpstreamAccount{
			Plugin: row.Plugin, AccountId: row.AccountID, Label: row.Label, Credential: line,
			ExpiresAt: row.ExpiresAt, NeedsLogin: row.NeedsLogin, Status: row.Status,
			BaseUrl: row.BaseURL, Proxy: row.Proxy, PluginConfig: row.PluginConfig,
		})
		if err != nil {
			results = append(results, upstreamImportResult{Plugin: row.Plugin, OK: false, Message: err.Error()})
			continue
		}
		for _, channelID := range row.Bindings {
			channel, err := model.GetChannelById(channelID, true)
			if err != nil || model.ManagedUpstreamPluginKey(channel) != row.Plugin {
				continue
			}
			_ = model.BindChannelUpstreamAccount(channel.Id, account.Id)
		}
		results = append(results, upstreamImportResult{AccountID: row.AccountID, Plugin: row.Plugin, OK: true})
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

// DeleteUpstreamAccount removes one or more accounts and every binding to
// them, then lets the plugin revoke each account's tokens once.
func DeleteUpstreamAccount(c *gin.Context) {
	var request upstreamActionRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		common.ApiError(c, err)
		return
	}
	ids := resolveIDList(request.AccountID, request.AccountIDs)
	if len(ids) == 0 {
		common.ApiError(c, common.NewMessage("An account is required"))
		return
	}
	results := make([]upstreamActionResult, 0, len(ids))
	for _, id := range ids {
		account := model.CachedUpstreamAccount(id)
		if account == nil {
			results = append(results, upstreamActionResult{AccountID: id, OK: false, Message: "No such upstream account"})
			continue
		}
		if err := model.DeleteUpstreamAccount(account.Id); err != nil {
			results = append(results, upstreamActionResult{AccountID: id, OK: false, Message: err.Error()})
			continue
		}
		if credential, ok := jsplugin.ParseCredential(account.Credential); ok {
			service.RevokeUpstreamAccountCredential(account.Plugin, account.BaseUrl, account.Proxy, account.PluginConfig, credential)
		}
		results = append(results, upstreamActionResult{AccountID: id, OK: true})
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

// importAccountRows accepts the export document, a bare array, or one account.
func importAccountRows(body []byte) ([]json.RawMessage, error) {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return nil, common.NewMessage("The import document is empty")
	}
	if trimmed[0] == '[' {
		var rows []json.RawMessage
		if err := json.Unmarshal(trimmed, &rows); err != nil {
			return nil, err
		}
		return rows, nil
	}
	var document struct {
		Accounts []json.RawMessage `json:"accounts"`
	}
	if err := json.Unmarshal(trimmed, &document); err != nil {
		return nil, err
	}
	if len(document.Accounts) > 0 {
		return document.Accounts, nil
	}
	return []json.RawMessage{trimmed}, nil
}

// vendorAccountPlugin names the plugin a vendor account row belongs to.
func vendorAccountPlugin(raw json.RawMessage) string {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return ""
	}
	has := func(names ...string) bool {
		for _, name := range names {
			value, ok := fields[name]
			if ok && strings.TrimSpace(string(value)) != "" && string(value) != "null" {
				return true
			}
		}
		return false
	}
	str := func(names ...string) string {
		for _, name := range names {
			value, ok := fields[name]
			if !ok {
				continue
			}
			var s string
			if err := json.Unmarshal(value, &s); err == nil && strings.TrimSpace(s) != "" {
				return strings.TrimSpace(s)
			}
		}
		return ""
	}
	if strings.EqualFold(str("plugin"), "qoder") || has("personalToken", "personal_token") {
		return "qoder"
	}
	accessToken := str("accessToken", "access_token")
	refreshToken := str("refreshToken", "refresh_token")
	domain := strings.ToLower(str("domain"))
	if strings.HasPrefix(accessToken, "dt-") || strings.HasPrefix(accessToken, "jt-") ||
		strings.HasPrefix(refreshToken, "drt-") || strings.HasPrefix(refreshToken, "jrt-") ||
		strings.Contains(domain, "qoder.com") || strings.Contains(domain, "qoder.sh") {
		return "qoder"
	}
	if has("accessToken", "access_token") {
		return "workbuddy"
	}
	if has("token") && has("refresh_token", "refreshToken") {
		return "trae"
	}
	return ""
}

// vendorAccountLine lets the plugin parse a vendor row as a pasted login and
// returns the credential line it produces.
func vendorAccountLine(ctx context.Context, pluginKey string, raw json.RawMessage, row upstreamAccountImport) (string, error) {
	plugin, ok := jsplugin.DefaultRegistry.Get(pluginKey)
	if !ok {
		return "", common.NewMessage("The plugin is not registered")
	}
	baseURL := row.BaseURL
	if strings.TrimSpace(baseURL) == "" {
		baseURL = plugin.Meta.BaseURL
	}
	callCtx, cancel := context.WithTimeout(ctx, 70*time.Second)
	defer cancel()
	login := jsplugin.LoginContext{State: "import", Config: plugin.ChannelConfigFor(nil)}
	step, err := plugin.CallLogin(callCtx, baseURL, login, nil, map[string]any{
		"fields": map[string]string{"credential": string(raw)},
	})
	if err != nil {
		return "", err
	}
	if step.Type != jsplugin.LoginStepDone || step.Result == nil {
		return "", errors.New("the plugin did not accept this account")
	}
	credential := jsplugin.Credential{
		Plugin: pluginKey, Data: step.Result.Credential, Headers: step.Result.Headers, Query: step.Result.Query,
		ExpiresAt: step.Result.ExpiresAt, AccountID: step.Result.AccountID, Label: step.Result.Label,
	}
	return credential.Line()
}

// upstreamPluginChannels loads the type-61 channels served by a provider
// plugin, with their keys.
func upstreamPluginChannels() ([]*model.Channel, error) {
	channels, err := model.GetAllChannels(0, 0, true, false)
	if err != nil {
		return nil, err
	}
	out := make([]*model.Channel, 0, len(channels))
	for _, channel := range channels {
		if channel.Type != constant.ChannelTypeTaskPlugin {
			continue
		}
		if _, ok := service.PluginOfChannel(channel); !ok {
			continue
		}
		out = append(out, channel)
	}
	return out, nil
}

func pluginKeyOf(channel *model.Channel) string {
	plugin, ok := service.PluginOfChannel(channel)
	if !ok {
		return ""
	}
	return plugin.Meta.Key
}

func importCredentialLine(raw json.RawMessage) (string, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return "", common.NewMessage("The row has no credential")
	}
	if strings.HasPrefix(trimmed, `"`) {
		var line string
		if err := json.Unmarshal(raw, &line); err != nil {
			return "", common.NewMessage("The row's credential is not a string")
		}
		return strings.TrimSpace(line), nil
	}
	var wrapper map[string]any
	if err := json.Unmarshal(raw, &wrapper); err != nil {
		return "", common.NewMessage("The row's credential is neither a string nor an object")
	}
	encoded, err := json.Marshal(wrapper)
	if err != nil {
		return "", common.NewMessage("The row's credential cannot be read")
	}
	return string(encoded), nil
}

func strconvQuote(value string) string {
	encoded, _ := json.Marshal(value)
	return string(encoded)
}
