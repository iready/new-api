package service

import (
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
	"github.com/gin-gonic/gin"
)

// DecideRelayRetry is the single retry decision for relay attempts. The reason
// is recorded in the request policy decision events of the log details.
func DecideRelayRetry(c *gin.Context, err *types.NewAPIError, retryTimes int) PolicyDecision {
	if err == nil {
		return PolicyDecision{Action: "stop", Reason: "request_completed", Source: "system"}
	}
	if ShouldSkipRetryAfterChannelAffinityFailure(c) {
		source := RequestPolicy(c).SessionModeSource
		if source == "" {
			source = "session_rule"
		}
		return PolicyDecision{Action: "stop", Reason: "strict_session", Source: source}
	}
	if GetChannelConstraints(c).SuppressesRetry() {
		return PolicyDecision{Action: "stop", Reason: "pinned_channel", Source: "channel_constraint"}
	}
	if types.IsChannelError(err) {
		return PolicyDecision{Action: "retry", Reason: "channel_error", Source: "system"}
	}
	if types.IsSkipRetryError(err) {
		return PolicyDecision{Action: "stop", Reason: "non_retryable_error", Source: "system"}
	}
	if retryTimes <= 0 {
		return PolicyDecision{Action: "stop", Reason: "attempt_budget_exhausted", Source: "global"}
	}
	code := err.StatusCode
	if code >= 200 && code < 300 {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if code < 100 || code > 599 {
		return PolicyDecision{Action: "retry", Reason: "unrecognized_status", Source: "system"}
	}
	if operation_setting.IsAlwaysSkipRetryCode(err.GetErrorCode()) || operation_setting.IsAlwaysSkipRetryStatusCode(code) {
		return PolicyDecision{Action: "stop", Reason: "system_retry_exclusion", Source: "system"}
	}
	if operation_setting.ShouldRetryByStatusCode(code) {
		return PolicyDecision{Action: "retry", Reason: "retry_status_matched", Source: "global"}
	}
	return PolicyDecision{Action: "stop", Reason: "status_not_retryable", Source: "global"}
}

func ShouldRetryRelayError(c *gin.Context, openaiErr *types.NewAPIError, retryTimes int) bool {
	return DecideRelayRetry(c, openaiErr, retryTimes).Action == "retry"
}

func ProcessChannelError(c *gin.Context, channelError types.ChannelError, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	if err == nil {
		return
	}
	upstreamURLs := common.UpstreamAddresses(c)
	logger.LogError(c, common.LogText("channel error (channel #%d, status code: %d): %s", channelError.ChannelId, err.StatusCode, common.LocalLogPreview(err.MaskSensitiveErrorWithStatusCode(upstreamURLs...))))
	managedPlugin := isManagedPluginCredential(channelError.UsingKey)
	if ShouldDisableChannel(err) && channelError.AutoBan && !managedPlugin {
		reason := err.MaskSensitiveErrorWithStatusCode(upstreamURLs...)
		gopool.Go(func() {
			DisableChannel(channelError, reason)
		})
	}
	if shouldParkPluginKey(err) {
		parkThrottledPluginKey(c, channelError, relayInfo, err)
	}
	if !channelError.IsMultiKey && !managedPlugin {
		parkOrdinaryChannelOnError(c, channelError, relayInfo, err)
	}

	RecordRelayErrorLog(c, channelError.ChannelId, err, relayInfo)
}

// shouldParkPluginKey is the single decision that a model on this channel is
// temporarily rate-limited by the upstream. Context-length errors such as
// Trae 4026 belong to the caller's prompt, not the account, so they never park
// the account for other requests.
func shouldParkPluginKey(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	return err.StatusCode == http.StatusTooManyRequests
}

const (
	minPluginParkSeconds     int64 = 60
	defaultPluginParkSeconds int64 = 120
	maxPluginParkSeconds     int64 = 300
)

// parkSeconds picks a short parking window (1-5 minutes) after an upstream 429.
// Prose reset timestamps in error messages describe daily quota windows, not a
// multi-hour account lock, so they are never parsed into cooldowns.
func parkSeconds(c *gin.Context) int64 {
	if hinted := common.GetContextKeyInt(c, constant.ContextKeyUpstreamRetryAfter); hinted > 0 {
		seconds := int64(hinted)
		if seconds < minPluginParkSeconds {
			return minPluginParkSeconds
		}
		if seconds > maxPluginParkSeconds {
			return maxPluginParkSeconds
		}
		return seconds
	}
	return defaultPluginParkSeconds
}

func parkThrottledPluginKey(c *gin.Context, channelError types.ChannelError, relayInfo *relaycommon.RelayInfo, err *types.NewAPIError) {
	if channelError.UsingKey == "" {
		return
	}
	// Park the model that was throttled, not the whole account.
	modelName := ""
	if relayInfo != nil {
		modelName = relayInfo.OriginModelName
	}
	// Park the mapped upstream model: its window is what the upstream
	// throttled, and the cooldown check resolves through the same mapping.
	if mappingAny, exists := common.GetContextKey(c, constant.ContextKeyChannelModelMapping); exists && mappingAny != nil {
		if mapping, ok := mappingAny.(map[string]string); ok {
			if mapped := mapping[modelName]; strings.TrimSpace(mapped) != "" {
				modelName = mapped
			}
		}
	}
	seconds := parkSeconds(c)
	channelID, usingKey := channelError.ChannelId, channelError.UsingKey
	// Update in-memory cooldown synchronously for managed upstream accounts so an
	// immediate retry skips the throttled account without a race window.
	model.MarkMultiKeyCooldown(channelID, usingKey, seconds, modelName)
}

func isManagedPluginCredential(usingKey string) bool {
	if usingKey == "" {
		return false
	}
	cred, ok := jsplugin.ParseCredential(usingKey)
	return ok && model.IsManagedUpstreamPlugin(cred.Plugin)
}

var quotaOrCredentialKeywords = []string{
	"余额不足",
	"无可用资源包",
	"账户已欠费",
	"insufficient_quota",
	"insufficient balance",
	"your credit balance is too low",
	"you exceeded your current quota",
	"api key has expired",
	"invalid_api_key",
}

func isQuotaOrCredentialExhaustedError(err *types.NewAPIError) bool {
	if err == nil {
		return false
	}
	if err.StatusCode == http.StatusUnauthorized {
		return true
	}
	lowerMsg := strings.ToLower(err.Error())
	for _, kw := range quotaOrCredentialKeywords {
		if strings.Contains(lowerMsg, kw) {
			return true
		}
	}
	return false
}

func parkOrdinaryChannelOnError(c *gin.Context, channelError types.ChannelError, relayInfo *relaycommon.RelayInfo, err *types.NewAPIError) {
	if err == nil || channelError.ChannelId <= 0 || RelayErrorSource(err) == "local" {
		return
	}
	if isQuotaOrCredentialExhaustedError(err) {
		model.ParkOrdinaryChannelCooldown(channelError.ChannelId, "", maxPluginParkSeconds)
		return
	}
	if err.StatusCode != http.StatusTooManyRequests {
		return
	}
	modelName := ""
	if relayInfo != nil {
		modelName = relayInfo.OriginModelName
	}
	if mappingAny, exists := common.GetContextKey(c, constant.ContextKeyChannelModelMapping); exists && mappingAny != nil {
		if mapping, ok := mappingAny.(map[string]string); ok {
			if mapped := mapping[modelName]; strings.TrimSpace(mapped) != "" {
				modelName = mapped
			}
		}
	}
	model.ParkOrdinaryChannelCooldown(channelError.ChannelId, modelName, parkSeconds(c))
}

// RecordRelayErrorLog writes the error log of a failed relay request when
// error logs are on, and always for a stream the upstream ended without
// output. channelId is 0 for a request that reached no channel.
func RecordRelayErrorLog(c *gin.Context, channelId int, err *types.NewAPIError, relayInfo *relaycommon.RelayInfo) {
	// A stream the upstream ended without output leaves no consume log once
	// it is refunded, so it is logged even with error logs off.
	emptyFailure := relayInfo != nil && relayInfo.StreamStatus.EndedWithoutEvent()
	if (!constant.ErrorLogEnabled && !emptyFailure) || !types.IsRecordErrorLog(err) {
		return
	}
	userId := c.GetInt("id")
	tokenName := c.GetString("token_name")
	modelName := c.GetString("original_model")
	tokenId := c.GetInt("token_id")
	userGroup := c.GetString("group")
	other := model.NewLogOther()
	if c.Request != nil && c.Request.URL != nil {
		other.SetPublic("request_path", c.Request.URL.Path)
	}
	other.SetPublic("error_type", err.GetErrorType())
	other.SetPublic("error_code", err.GetErrorCode())
	other.SetPublic("status_code", err.StatusCode)
	if emptyFailure {
		other.SetPublic("empty_failure", true)
	}
	AppendRelayLogAdminInfo(c, relayInfo, other)
	appendRequestPluginRecord(relayInfo, other)
	AppendResponseModelLogInfo(relayInfo, other)
	AppendTaskPluginContextAuditInfo(c, other)
	startTime := common.GetContextKeyTime(c, constant.ContextKeyRequestStartTime)
	if startTime.IsZero() {
		startTime = time.Now()
	}
	useTimeSeconds := int(time.Since(startTime).Seconds())
	model.RecordErrorLog(c, userId, channelId, modelName, tokenName, err.MaskSensitiveErrorWithStatusCode(common.UpstreamAddresses(c)...), tokenId, useTimeSeconds, common.GetContextKeyBool(c, constant.ContextKeyIsStream), userGroup, other)
}
