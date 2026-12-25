package controller

import (
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/service"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/gin-gonic/gin"
)

type upstreamAccountBalance struct {
	Amount    float64 `json:"amount"`
	Currency  string  `json:"currency"`
	Used      float64 `json:"used"`
	Limit     float64 `json:"limit"`
	Unit      string  `json:"unit"`
	Error     string  `json:"error"`
	UpdatedAt int64   `json:"updated_at"`
	// ResetAt is when the earliest active credit package expires, 0 when the
	// vendor does not say.
	ResetAt int64 `json:"reset_at"`
	// Details break the balance into its packages, when the vendor reports
	// them: name, remaining/used/size, deduction end and grant reason.
	Details []upstreamPackageDetail `json:"details,omitempty"`
}

type upstreamPackageDetail struct {
	Name        string  `json:"name"`
	Remaining   float64 `json:"remaining"`
	Used        float64 `json:"used"`
	Size        float64 `json:"size"`
	Unit        string  `json:"unit"`
	ExpiresAt   int64   `json:"expires_at"`
	GrantReason string  `json:"grant_reason"`
	InUse       bool    `json:"in_use"`
	Expired     bool    `json:"expired"`
}

type upstreamAccountCheckin struct {
	At      string `json:"at"`
	State   string `json:"state"`
	Credits int64  `json:"credits"`
	Message string `json:"message,omitempty"`
}

type upstreamAccountBinding struct {
	ChannelID   int    `json:"channel_id"`
	ChannelName string `json:"channel_name"`
	Sort        int    `json:"sort"`
}

type upstreamAccountView struct {
	ID             int    `json:"id"`
	Plugin         string `json:"plugin"`
	Realm          string `json:"realm,omitempty"`
	AccountID      string `json:"account_id"`
	Label          string `json:"label"`
	ExpiresAt      int64  `json:"expires_at"`
	NeedsLogin     bool   `json:"needs_login"`
	Status         string `json:"status"`
	DisabledReason string `json:"disabled_reason,omitempty"`
	DisabledTime   int64  `json:"disabled_time,omitempty"`
	CooldownUntil  int64  `json:"cooldown_until"`
	// ModelCooldowns lists models parked until a unix second, empty when none.
	ModelCooldowns map[string]int64 `json:"model_cooldowns,omitempty"`
	// CheckinDueAt is today's planned local check-in second, 0 when the
	// plugin does not check in.
	CheckinDueAt         int64  `json:"checkin_due_at"`
	CheckinTodayState    string `json:"checkin_today_state"`
	CheckinAttemptsToday int    `json:"checkin_attempts_today"`
	CheckinNextAt        int64  `json:"checkin_next_at"`
	// TodayUsed is the growth of cumulative used credits since the day's
	// first balance observation, 0 when no baseline exists yet.
	TodayUsed        float64                  `json:"today_used"`
	BaseURL          string                   `json:"base_url"`
	Proxy            string                   `json:"proxy"`
	BalanceSupported bool                     `json:"balance_supported"`
	Balance          upstreamAccountBalance   `json:"balance"`
	Checkin          upstreamAccountCheckin   `json:"checkin"`
	Bindings         []upstreamAccountBinding `json:"bindings"`
}

type upstreamActionRequest struct {
	AccountID  int   `json:"account_id"`
	AccountIDs []int `json:"account_ids"`
	ChannelID  int   `json:"channel_id"`
	ChannelIDs []int `json:"channel_ids"`
}

func resolveIDList(single int, list []int) []int {
	seen := make(map[int]struct{}, len(list)+1)
	out := make([]int, 0, len(list)+1)
	if single > 0 {
		seen[single] = struct{}{}
		out = append(out, single)
	}
	for _, id := range list {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

type upstreamActionResult struct {
	AccountID int    `json:"account_id"`
	ChannelID int    `json:"channel_id"`
	OK        bool   `json:"ok"`
	Message   string `json:"message"`
}

// ListUpstreamAccounts lists the account store with each account's bindings.
func ListUpstreamAccounts(c *gin.Context) {
	items, err := upstreamAccountViews()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{
		"items":    items,
		"schedule": service.GetUpstreamScheduleView(time.Now()),
	}})
}

// UpdateUpstreamSchedule persists the periodic check-in and balance refresh
// schedule in the options table and wakes the scheduler loops immediately.
func UpdateUpstreamSchedule(c *gin.Context) {
	var request operation_setting.UpstreamScheduleSetting
	if err := c.ShouldBindJSON(&request); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := operation_setting.ValidateUpstreamScheduleSetting(request); err != nil {
		common.ApiError(c, err)
		return
	}
	if err := model.UpdateOptionsBulk(operation_setting.UpstreamScheduleOptionMap(request)); err != nil {
		common.ApiError(c, err)
		return
	}
	service.NotifyUpstreamScheduleChanged()
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"schedule": service.GetUpstreamScheduleView(time.Now()),
		},
	})
}

// CheckInUpstreamAccounts runs the plugin's scheduled work now for the named
// accounts, or for every account.
func CheckInUpstreamAccounts(c *gin.Context) {
	var request upstreamActionRequest
	_ = c.ShouldBindJSON(&request)
	accounts, err := upstreamTargetAccountsMulti(resolveIDList(request.AccountID, request.AccountIDs))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	results := make([]upstreamActionResult, 0, len(accounts))
	for _, account := range accounts {
		err := service.RunUpstreamAccountScheduled(c.Request.Context(), account.Id)
		result := upstreamActionResult{AccountID: account.Id, OK: err == nil}
		if err != nil {
			result.Message = err.Error()
		} else if refreshed := model.CachedUpstreamAccount(account.Id); refreshed != nil {
			if state := upstreamCheckinOfCredential(refreshed.Credential); state.State == "failed" {
				result.OK = false
				result.Message = state.Message
			}
		}
		results = append(results, result)
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

// RefreshUpstreamBalances queries the plugin balance of the named accounts, or
// of every account whose plugin reports one.
func RefreshUpstreamBalances(c *gin.Context) {
	var request upstreamActionRequest
	_ = c.ShouldBindJSON(&request)
	ids := resolveIDList(request.AccountID, request.AccountIDs)
	accounts, err := upstreamTargetAccountsMulti(ids)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	results := make([]upstreamActionResult, 0, len(accounts))
	for _, account := range accounts {
		result := upstreamActionResult{AccountID: account.Id}
		plugin, ok := jsplugin.DefaultRegistry.Get(account.Plugin)
		if !ok || !pluginReportsBalance(plugin) {
			result.Message = "this plugin does not report a balance"
			results = append(results, result)
			continue
		}
		if err := service.FetchUpstreamAccountBalance(c.Request.Context(), account.Id); err != nil {
			result.Message = err.Error()
		} else {
			result.OK = true
		}
		results = append(results, result)
	}
	if len(ids) == 0 {
		service.RecordUpstreamBalanceRefresh(common.GetTimestamp())
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

type upstreamLoginStartRequest struct {
	Plugin  string `json:"plugin"`
	BaseURL string `json:"base_url"`
	Proxy   string `json:"proxy"`
}

// StartUpstreamAccountLogin opens an account login on the account page: no
// channel is involved, and the finished credential is stored on the account.
func StartUpstreamAccountLogin(c *gin.Context) {
	identity, ok := pluginLoginIdentity(c)
	if !ok {
		return
	}
	var request upstreamLoginStartRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiError(c, common.NewMessage("Invalid parameters"))
		return
	}
	result, err := service.StartPluginAccountLogin(c.Request.Context(), identity, request.Plugin, request.BaseURL, request.Proxy)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"flow": result.Flow, "step": result.Step}})
}

// ContinueUpstreamAccountLogin submits an input to an account login flow.
func ContinueUpstreamAccountLogin(c *gin.Context) {
	identity, ok := pluginLoginIdentity(c)
	if !ok {
		return
	}
	var request pluginLoginContinueRequest
	if err := common.DecodeJson(c.Request.Body, &request); err != nil {
		common.ApiError(c, common.NewMessage("Invalid parameters"))
		return
	}
	result, err := service.ContinuePluginLogin(c.Request.Context(), identity, 0, request.Flow, request.Input)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if result.Step.Credential != nil {
		model.LoadUpstreamAccountCache()
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"step": result.Step}})
}

// ListUpstreamAccountChannels lists the channels a plugin account can bind to.
func ListUpstreamAccountChannels(c *gin.Context) {
	plugin := strings.TrimSpace(c.Query("plugin"))
	realm := strings.ToLower(strings.TrimSpace(c.Query("realm")))
	channels, err := upstreamPluginChannels()
	if err != nil {
		common.ApiError(c, err)
		return
	}
	items := make([]gin.H, 0, len(channels))
	for _, channel := range channels {
		pk := pluginKeyOf(channel)
		if plugin != "" && pk != plugin {
			continue
		}
		if pk == "" {
			continue
		}
		cr := channelRealm(channel)
		if realm != "" && cr != "" && cr != realm {
			continue
		}
		entry := gin.H{
			"id":          channel.Id,
			"name":        channel.Name,
			"plugin":      pk,
			"status":      channel.Status,
			"priority":    channel.GetPriority(),
			"group":       channel.Group,
			"bound_count": 0,
		}
		if cr != "" {
			entry["realm"] = cr
		}
		if bound := model.CachedChannelUpstreamAccounts(channel.Id); len(bound) > 0 {
			boundIDs := make([]int, 0, len(bound))
			boundAccounts := make([]gin.H, 0, len(bound))
			for _, acct := range bound {
				if acct == nil {
					continue
				}
				label := strings.TrimSpace(acct.Label)
				if label == "" {
					label = acct.AccountId
				}
				boundIDs = append(boundIDs, acct.Id)
				boundAccounts = append(boundAccounts, gin.H{"id": acct.Id, "label": label})
			}
			entry["bound_count"] = len(boundIDs)
			entry["bound_account_ids"] = boundIDs
			entry["bound_accounts"] = boundAccounts
			if len(boundIDs) > 0 {
				entry["bound_account_id"] = boundIDs[0]
				entry["bound_account_label"] = boundAccounts[0]["label"]
			}
		}
		items = append(items, entry)
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": items}})
}

// BindUpstreamAccount appends one or more accounts to one or more channels
// without dropping existing pool bindings.
func BindUpstreamAccount(c *gin.Context) {
	var request upstreamActionRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		common.ApiError(c, err)
		return
	}
	accountIDs := resolveIDList(request.AccountID, request.AccountIDs)
	channelIDs := resolveIDList(request.ChannelID, request.ChannelIDs)
	if len(accountIDs) == 0 || len(channelIDs) == 0 {
		common.ApiError(c, common.NewMessage("An account and a channel are required"))
		return
	}
	results := make([]upstreamActionResult, 0, len(accountIDs)*len(channelIDs))
	for _, channelID := range channelIDs {
		channel, err := model.GetChannelById(channelID, true)
		if err != nil {
			results = append(results, upstreamActionResult{ChannelID: channelID, OK: false, Message: err.Error()})
			continue
		}
		channelPlugin := model.ManagedUpstreamPluginKey(channel)
		if _, ok := service.PluginOfChannel(channel); !ok || channelPlugin == "" {
			results = append(results, upstreamActionResult{ChannelID: channelID, OK: false, Message: "This channel does not use managed upstream accounts"})
			continue
		}
		chanRealm := channelRealm(channel)
		for _, accountID := range accountIDs {
			account := model.CachedUpstreamAccount(accountID)
			if account == nil || channelPlugin != account.Plugin {
				results = append(results, upstreamActionResult{
					AccountID: accountID,
					ChannelID: channel.Id,
					OK:        false,
					Message:   "The account does not belong to this channel's plugin",
				})
				continue
			}
			accountRealm := upstreamRealmOfAccount(account)
			if accountRealm != "" && chanRealm != "" && accountRealm != chanRealm {
				results = append(results, upstreamActionResult{
					AccountID: accountID,
					ChannelID: channel.Id,
					OK:        false,
					Message:   "The account region does not match the channel region",
				})
				continue
			}
			if err := model.BindChannelUpstreamAccount(channel.Id, account.Id); err != nil {
				logger.LogWarn(c, common.LogText("bind upstream account failed: account=%d channel=%d error=%v", account.Id, channel.Id, err))
				results = append(results, upstreamActionResult{AccountID: account.Id, ChannelID: channel.Id, OK: false, Message: err.Error()})
				continue
			}
			logger.LogInfo(c, common.LogText("bind upstream account: account=%d channel=%d plugin=%s", account.Id, channel.Id, account.Plugin))
			results = append(results, upstreamActionResult{AccountID: account.Id, ChannelID: channel.Id, OK: true})
		}
		activateManagedChannelIfBound(channel.Id)
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

// activateManagedChannelIfBound enables a newly created managed plugin channel
// that was parked as plugin_login_required / plugin_needs_login once at least
// one upstream account is bound to it.
func activateManagedChannelIfBound(channelID int) {
	if len(model.CachedChannelUpstreamAccounts(channelID)) == 0 {
		return
	}
	channel, err := model.GetChannelById(channelID, true)
	if err != nil || channel == nil {
		return
	}
	if channel.Status != common.ChannelStatusAutoDisabled {
		return
	}
	otherInfo := channel.GetOtherInfo()
	reason := strings.TrimSpace(textOf(otherInfo["status_reason"]))
	if reason != model.ChannelStatusReasonPluginLoginRequired && reason != model.ChannelStatusReasonPluginNeedsLogin {
		return
	}
	delete(otherInfo, "status_reason")
	delete(otherInfo, "status_time")
	channel.SetOtherInfo(otherInfo)
	channel.Status = common.ChannelStatusEnabled
	if err := model.DB.Model(&model.Channel{}).Where("id = ?", channel.Id).Updates(map[string]any{
		"status":     common.ChannelStatusEnabled,
		"other_info": channel.OtherInfo,
	}).Error; err != nil {
		common.SysLog(common.LogText("activate managed channel %d failed: %v", channel.Id, err))
		return
	}
	if err := channel.UpdateAbilities(nil); err != nil {
		common.SysLog(common.LogText("update abilities for activated channel %d failed: %v", channel.Id, err))
	}
	model.InitChannelCache()
}

// SetChannelUpstreamAccounts atomically replaces the ordered account pool of
// a managed provider plugin channel, and optionally updates its scheduling mode.
func SetChannelUpstreamAccounts(c *gin.Context) {
	var request struct {
		ChannelID    int    `json:"channel_id"`
		AccountIDs   []int  `json:"account_ids"`
		MultiKeyMode string `json:"multi_key_mode"`
	}
	if err := c.ShouldBindJSON(&request); err != nil || request.ChannelID <= 0 {
		common.ApiError(c, common.NewMessage("A channel is required"))
		return
	}
	channel, err := model.GetChannelById(request.ChannelID, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	channelPlugin := model.ManagedUpstreamPluginKey(channel)
	if _, ok := service.PluginOfChannel(channel); !ok || channelPlugin == "" {
		common.ApiError(c, common.NewMessage("This channel does not use managed upstream accounts"))
		return
	}
	mode := strings.TrimSpace(request.MultiKeyMode)
	if mode != "" && mode != "polling" && mode != "random" {
		common.ApiError(c, common.NewMessage("Scheduling mode must be polling or random"))
		return
	}
	chanRealm := channelRealm(channel)
	uniqueIDs := resolveIDList(0, request.AccountIDs)
	for _, accountID := range uniqueIDs {
		account := model.CachedUpstreamAccount(accountID)
		if account == nil || account.Plugin != channelPlugin {
			common.ApiError(c, common.NewMessage("The account does not belong to this channel's plugin"))
			return
		}
		accountRealm := upstreamRealmOfAccount(account)
		if accountRealm != "" && chanRealm != "" && accountRealm != chanRealm {
			common.ApiError(c, common.NewMessage("The account region does not match the channel region"))
			return
		}
	}
	if err := model.SetChannelUpstreamAccounts(channel.Id, uniqueIDs); err != nil {
		common.ApiError(c, err)
		return
	}
	if mode != "" {
		channel.ChannelInfo.MultiKeyMode = constant.MultiKeyMode(mode)
		if err := channel.SaveChannelInfo(); err != nil {
			common.ApiError(c, err)
			return
		}
		model.InitChannelCache()
	}
	activateManagedChannelIfBound(channel.Id)
	logger.LogInfo(c, common.LogText("set channel upstream accounts: channel=%d count=%d mode=%s plugin=%s", channel.Id, len(uniqueIDs), mode, channelPlugin))
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"channel_id": channel.Id, "account_ids": uniqueIDs, "multi_key_mode": mode}})
}

// UnbindUpstreamAccount removes one or more bindings; accounts keep their credentials.
func UnbindUpstreamAccount(c *gin.Context) {
	var request upstreamActionRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		common.ApiError(c, err)
		return
	}
	accountIDs := resolveIDList(request.AccountID, request.AccountIDs)
	channelIDs := resolveIDList(request.ChannelID, request.ChannelIDs)
	if len(accountIDs) == 0 || len(channelIDs) == 0 {
		common.ApiError(c, common.NewMessage("An account and a channel are required"))
		return
	}
	results := make([]upstreamActionResult, 0, len(accountIDs)*len(channelIDs))
	for _, channelID := range channelIDs {
		for _, accountID := range accountIDs {
			if err := model.UnbindChannelUpstreamAccount(channelID, accountID); err != nil {
				results = append(results, upstreamActionResult{AccountID: accountID, ChannelID: channelID, OK: false, Message: err.Error()})
				continue
			}
			results = append(results, upstreamActionResult{AccountID: accountID, ChannelID: channelID, OK: true})
		}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

type upstreamStatusRequest struct {
	AccountID  int    `json:"account_id"`
	AccountIDs []int  `json:"account_ids"`
	Status     string `json:"status"`
}

// UpdateUpstreamAccountStatus enables or manually disables one or more
// upstream accounts without touching their credentials or bindings.
func UpdateUpstreamAccountStatus(c *gin.Context) {
	var request upstreamStatusRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		common.ApiError(c, err)
		return
	}
	ids := resolveIDList(request.AccountID, request.AccountIDs)
	if len(ids) == 0 {
		common.ApiError(c, common.NewMessage("An account is required"))
		return
	}
	updates := map[string]any{}
	switch strings.TrimSpace(request.Status) {
	case "enabled":
		updates["status"] = common.ChannelStatusEnabled
		updates["disabled_reason"] = ""
		updates["disabled_time"] = int64(0)
	case "disabled":
		updates["status"] = common.ChannelStatusManuallyDisabled
		updates["disabled_reason"] = ""
		updates["disabled_time"] = common.GetTimestamp()
	default:
		common.ApiError(c, common.NewMessage("Status must be enabled or disabled"))
		return
	}
	results := make([]upstreamActionResult, 0, len(ids))
	for _, id := range ids {
		if model.CachedUpstreamAccount(id) == nil {
			results = append(results, upstreamActionResult{AccountID: id, OK: false, Message: "No such upstream account"})
			continue
		}
		if err := model.UpdateUpstreamAccountFields(id, updates); err != nil {
			results = append(results, upstreamActionResult{AccountID: id, OK: false, Message: err.Error()})
			continue
		}
		results = append(results, upstreamActionResult{AccountID: id, OK: true})
	}
	logger.LogInfo(c, common.LogText("update upstream account status: count=%d status=%s", len(ids), request.Status))
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

type upstreamClearCooldownRequest struct {
	AccountID  int    `json:"account_id"`
	AccountIDs []int  `json:"account_ids"`
	Model      string `json:"model"`
}

// ClearUpstreamAccountCooldown clears one model's cooldown or all cooldowns on
// one or more upstream accounts so traffic can retry immediately.
func ClearUpstreamAccountCooldown(c *gin.Context) {
	var request upstreamClearCooldownRequest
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
		if err := model.ClearUpstreamAccountCooldown(id, request.Model); err != nil {
			results = append(results, upstreamActionResult{AccountID: id, OK: false, Message: err.Error()})
			continue
		}
		results = append(results, upstreamActionResult{AccountID: id, OK: true})
	}
	logger.LogInfo(c, common.LogText("clear upstream account cooldown: count=%d model=%s", len(ids), strings.TrimSpace(request.Model)))
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

type upstreamUpdateRequest struct {
	AccountID  int     `json:"account_id"`
	AccountIDs []int   `json:"account_ids"`
	Label      *string `json:"label"`
	Proxy      *string `json:"proxy"`
	BaseURL    *string `json:"base_url"`
}

// UpdateUpstreamAccount updates display metadata and transport overrides (label,
// proxy, base_url) for one or more upstream accounts.
func UpdateUpstreamAccount(c *gin.Context) {
	var request upstreamUpdateRequest
	if err := c.ShouldBindJSON(&request); err != nil {
		common.ApiError(c, err)
		return
	}
	ids := resolveIDList(request.AccountID, request.AccountIDs)
	if len(ids) == 0 {
		common.ApiError(c, common.NewMessage("An account is required"))
		return
	}
	updates := map[string]any{}
	if request.Label != nil && len(ids) == 1 {
		updates["label"] = strings.TrimSpace(*request.Label)
	}
	if request.Proxy != nil {
		updates["proxy"] = strings.TrimSpace(*request.Proxy)
	}
	if request.BaseURL != nil {
		updates["base_url"] = strings.TrimSpace(*request.BaseURL)
	}
	if len(updates) == 0 {
		c.JSON(http.StatusOK, gin.H{"success": true})
		return
	}
	results := make([]upstreamActionResult, 0, len(ids))
	for _, id := range ids {
		if model.CachedUpstreamAccount(id) == nil {
			results = append(results, upstreamActionResult{AccountID: id, OK: false, Message: "No such upstream account"})
			continue
		}
		if err := model.UpdateUpstreamAccountFields(id, updates); err != nil {
			results = append(results, upstreamActionResult{AccountID: id, OK: false, Message: err.Error()})
			continue
		}
		results = append(results, upstreamActionResult{AccountID: id, OK: true})
	}
	logger.LogInfo(c, common.LogText("update upstream account: count=%d", len(ids)))
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": results}})
}

func upstreamTargetAccountsMulti(ids []int) ([]*model.UpstreamAccount, error) {
	if len(ids) > 0 {
		accounts := make([]*model.UpstreamAccount, 0, len(ids))
		for _, id := range ids {
			account := model.CachedUpstreamAccount(id)
			if account == nil {
				return nil, common.NewMessage("No such upstream account")
			}
			accounts = append(accounts, account)
		}
		return accounts, nil
	}
	accounts, err := model.ListUpstreamAccounts()
	if err != nil {
		return nil, err
	}
	if len(accounts) == 0 {
		return nil, common.NewMessage("There is no upstream account to work on")
	}
	return accounts, nil
}

func upstreamAccountViews() ([]upstreamAccountView, error) {
	accounts, err := model.ListUpstreamAccounts()
	if err != nil {
		return nil, err
	}
	var bindings []*model.ChannelUpstreamAccount
	if err := model.DB.Order("channel_id, sort").Find(&bindings).Error; err != nil {
		return nil, err
	}
	channelNames := map[int]string{}
	for _, binding := range bindings {
		if _, ok := channelNames[binding.ChannelId]; ok {
			continue
		}
		if channel, err := model.GetChannelById(binding.ChannelId, false); err == nil {
			channelNames[binding.ChannelId] = channel.Name
		}
	}
	byAccount := map[int][]upstreamAccountBinding{}
	for _, binding := range bindings {
		byAccount[binding.AccountId] = append(byAccount[binding.AccountId], upstreamAccountBinding{
			ChannelID: binding.ChannelId, ChannelName: channelNames[binding.ChannelId], Sort: binding.Sort,
		})
	}
	now := common.GetTimestamp()
	nowTime := time.Unix(now, 0)
	today := todayKey(nowTime)
	items := make([]upstreamAccountView, 0, len(accounts))
	for _, account := range accounts {
		checkin := upstreamCheckinOfCredential(account.Credential)
		plugin, pluginOK := jsplugin.DefaultRegistry.Get(account.Plugin)
		hasScheduledHook := pluginOK && plugin.HasProviderHook("scheduled")
		checkedToday := checkin.At == today && (checkin.State == "checked" || checkin.State == "already")
		failedToday := checkin.At == today && checkin.State != "" && !checkedToday
		schedInfo := service.InspectAccountCheckinSchedule(account, hasScheduledHook, checkedToday, failedToday, nowTime)

		item := upstreamAccountView{
			ID: account.Id, Plugin: account.Plugin, Realm: upstreamRealmOfAccount(account), AccountID: account.AccountId, Label: account.Label,
			ExpiresAt: account.ExpiresAt, NeedsLogin: account.NeedsLogin, BaseURL: account.BaseUrl,
			Proxy: account.Proxy, DisabledReason: account.DisabledReason, DisabledTime: account.DisabledTime,
			CooldownUntil:        account.CooldownUntil,
			ModelCooldowns:       model.ActiveModelCooldowns(account, now),
			CheckinDueAt:         schedInfo.DueAt,
			CheckinTodayState:    schedInfo.TodayState,
			CheckinAttemptsToday: schedInfo.AttemptsToday,
			CheckinNextAt:        schedInfo.NextAt,
			Balance:              upstreamBalanceOfAccount(account), Checkin: checkin,
			Bindings: byAccount[account.Id],
		}
		if item.Bindings == nil {
			item.Bindings = []upstreamAccountBinding{}
		}
		item.Status = upstreamAccountStatus(account, now)
		if account.UsageDay == today && account.UsageDayStart > 0 {
			item.TodayUsed = math.Max(0, upstreamUsedOfAccount(account)-account.UsageDayStart)
		}
		if pluginOK {
			item.BalanceSupported = pluginReportsBalance(plugin)
		}
		items = append(items, item)
	}
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].Plugin != items[j].Plugin {
			return items[i].Plugin < items[j].Plugin
		}
		return items[i].AccountID < items[j].AccountID
	})
	return items, nil
}

func channelRealm(channel *model.Channel) string {
	if channel == nil {
		return ""
	}
	pk := pluginKeyOf(channel)
	var setting struct {
		PluginConfig struct {
			Realm string `json:"realm"`
		} `json:"plugin_config"`
	}
	if channel.Setting != nil && *channel.Setting != "" {
		_ = common.Unmarshal([]byte(*channel.Setting), &setting)
	}
	switch strings.ToLower(strings.TrimSpace(setting.PluginConfig.Realm)) {
	case "intl", "global", "us", "sg":
		return "intl"
	case "cn":
		return "cn"
	}
	base := strings.ToLower(strings.TrimSpace(channel.GetBaseURL()))
	if strings.Contains(base, "trae.ai") || strings.Contains(base, "traeapi.us") || strings.Contains(base, "qoder.sh") ||
		strings.Contains(base, "workbuddy.ai") || strings.Contains(base, "codebuddy.ai") ||
		(strings.Contains(base, "qoder.com") && !strings.Contains(base, "qoder.com.cn")) {
		return "intl"
	}
	if pk == "trae" || pk == "qoder" || pk == "workbuddy" {
		return "cn"
	}
	return ""
}

func upstreamRealmOfAccount(account *model.UpstreamAccount) string {
	credential, ok := jsplugin.ParseCredential(account.Credential)
	if !ok || len(credential.Data) == 0 {
		return ""
	}
	var fields struct {
		Realm  string `json:"realm"`
		Host   string `json:"host"`
		Domain string `json:"domain"`
	}
	if err := common.Unmarshal(credential.Data, &fields); err != nil {
		return ""
	}
	switch strings.ToLower(strings.TrimSpace(fields.Realm)) {
	case "intl", "global", "us", "sg":
		return "intl"
	case "cn":
		return "cn"
	}
	target := strings.ToLower(fields.Host + " " + fields.Domain)
	if strings.Contains(target, "trae.ai") || strings.Contains(target, "traeapi.us") || strings.Contains(target, "qoder.sh") ||
		strings.Contains(target, "workbuddy.ai") || strings.Contains(target, "codebuddy.ai") ||
		(strings.Contains(target, "qoder.com") && !strings.Contains(target, "qoder.com.cn")) {
		return "intl"
	}
	if account.Plugin == "trae" || account.Plugin == "qoder" || account.Plugin == "workbuddy" {
		return "cn"
	}
	return ""
}

func upstreamAccountStatus(account *model.UpstreamAccount, now int64) string {
	if account.CooldownUntil > now {
		return "cooling"
	}
	if account.NeedsLogin {
		return "needs_login"
	}
	switch account.Status {
	case common.ChannelStatusEnabled:
		return "enabled"
	case common.ChannelStatusManuallyDisabled:
		return "disabled"
	default:
		return "auto_disabled"
	}
}

func upstreamBalanceOfAccount(account *model.UpstreamAccount) upstreamAccountBalance {
	balance := upstreamAccountBalance{}
	if strings.TrimSpace(account.BalanceDetail) == "" {
		return balance
	}
	var detail model.ChannelBalanceDetail
	if err := common.Unmarshal([]byte(account.BalanceDetail), &detail); err != nil {
		return balance
	}
	balance.Error = detail.Error
	if detail.Amount != nil {
		balance.Amount, balance.Currency = *detail.Amount, detail.Currency
	}
	if len(detail.Windows) > 0 {
		window := detail.Windows[0]
		balance.Used, balance.Limit, balance.Unit = window.Used, window.Limit, window.Unit
		balance.ResetAt = window.ResetAt
	}
	for _, row := range detail.Details {
		balance.Details = append(balance.Details, upstreamPackageDetail{
			Name:        row.Name.Text("zh"),
			Remaining:   row.Remaining,
			Used:        row.Used,
			Size:        row.Size,
			Unit:        row.Unit,
			ExpiresAt:   row.ExpiresAt,
			GrantReason: row.GrantReason,
			InUse:       row.InUse,
			Expired:     row.Expired,
		})
	}
	if detail.Error == "" {
		balance.UpdatedAt = account.BalanceTime
	}
	return balance
}

func upstreamCheckinOfCredential(line string) upstreamAccountCheckin {
	credential, ok := jsplugin.ParseCredential(line)
	if !ok {
		return upstreamAccountCheckin{}
	}
	var fields map[string]any
	if common.Unmarshal(credential.Data, &fields) != nil {
		return upstreamAccountCheckin{}
	}
	state := upstreamAccountCheckin{}
	if raw, ok := fields["checkin"].(map[string]any); ok {
		state.At = strings.TrimSpace(textOf(raw["at"]))
		state.State = strings.TrimSpace(textOf(raw["state"]))
		state.Credits = int64ValueOf(raw["credits"])
		state.Message = strings.TrimSpace(textOf(raw["message"]))
	}
	return state
}

func todayKey(now time.Time) string {
	return now.In(time.FixedZone("CST", 8*3600)).Format("2006-01-02")
}

// upstreamUsedOfAccount sums the used credits of every package in the
// account's last balance, matching the day-baseline write path.
func upstreamUsedOfAccount(account *model.UpstreamAccount) float64 {
	if strings.TrimSpace(account.BalanceDetail) == "" {
		return 0
	}
	var detail model.ChannelBalanceDetail
	if err := common.Unmarshal([]byte(account.BalanceDetail), &detail); err != nil {
		return 0
	}
	if len(detail.Details) > 0 {
		total := float64(0)
		for _, row := range detail.Details {
			total += row.Used
		}
		return total
	}
	if len(detail.Windows) > 0 {
		return detail.Windows[0].Used
	}
	return 0
}

func upstreamAccountRemain(account *model.UpstreamAccount) float64 {
	if strings.TrimSpace(account.BalanceDetail) == "" {
		return 0
	}
	var detail model.ChannelBalanceDetail
	if err := common.Unmarshal([]byte(account.BalanceDetail), &detail); err != nil {
		return 0
	}
	if len(detail.Windows) > 0 {
		window := detail.Windows[0]
		if window.Limit > 0 {
			return window.Limit - window.Used
		}
	}
	if detail.Amount != nil {
		return *detail.Amount
	}
	return 0
}
func textOf(value any) string {
	text, _ := value.(string)
	return text
}

func int64ValueOf(value any) int64 {
	switch typed := value.(type) {
	case float64:
		return int64(typed)
	case int64:
		return typed
	case string:
		parsed, _ := strconv.ParseInt(strings.TrimSpace(typed), 10, 64)
		return parsed
	}
	return 0
}
