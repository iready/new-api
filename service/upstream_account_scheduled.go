package service

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/bytedance/gopkg/util/gopool"
)

// beijingOffsetSeconds is the fixed UTC+8 offset the check-in day uses. China
// has no daylight saving time, so a fixed zone is exact.
const beijingOffsetSeconds = 8 * 3600

// checkinAttempt tracks one account's scheduled check-in attempts for the
// current Beijing calendar day.
type checkinAttempt struct {
	day     string
	count   int
	lastAt  time.Time
	running bool
}

var checkinAttempts = struct {
	mu        sync.Mutex
	byAccount map[int]*checkinAttempt
}{byAccount: map[int]*checkinAttempt{}}

var balanceRuntime = struct {
	mu        sync.Mutex
	lastRunAt int64
	nextRunAt int64
	running   bool
}{}

var (
	balanceWakeCh = make(chan struct{}, 1)
	checkinWakeCh = make(chan struct{}, 1)
)

// UpstreamScheduleView is the live configuration and runtime status exposed to
// the upstream-accounts page.
type UpstreamScheduleView struct {
	CheckinEnabled         bool  `json:"checkin_enabled"`
	CheckinStartHour       int   `json:"checkin_start_hour"`
	CheckinEndHour         int   `json:"checkin_end_hour"`
	CheckinMaxAttempts     int   `json:"checkin_max_attempts"`
	CheckinRetryMinutes    int   `json:"checkin_retry_minutes"`
	BalanceEnabled         bool  `json:"balance_enabled"`
	BalanceIntervalMinutes int   `json:"balance_interval_minutes"`
	LastBalanceAt          int64 `json:"last_balance_at"`
	NextBalanceAt          int64 `json:"next_balance_at"`
}

// AccountCheckinScheduleInfo describes the authoritative daily check-in state
// for one upstream account.
type AccountCheckinScheduleInfo struct {
	DueAt         int64  `json:"checkin_due_at"`
	TodayState    string `json:"checkin_today_state"`
	AttemptsToday int    `json:"checkin_attempts_today"`
	NextAt        int64  `json:"checkin_next_at"`
}

// NotifyUpstreamScheduleChanged wakes both scheduled loops so UI changes to
// enabled flags, intervals, or check-in windows apply immediately without restart.
func NotifyUpstreamScheduleChanged() {
	select {
	case balanceWakeCh <- struct{}{}:
	default:
	}
	select {
	case checkinWakeCh <- struct{}{}:
	default:
	}
}

// RecordUpstreamBalanceRefresh updates the balance refresh telemetry when a
// full balance pass completes (scheduled or manual).
func RecordUpstreamBalanceRefresh(at int64) {
	if at <= 0 {
		at = time.Now().Unix()
	}
	setting := operation_setting.GetUpstreamScheduleSetting()
	balanceRuntime.mu.Lock()
	balanceRuntime.lastRunAt = at
	if setting.BalanceEnabled {
		balanceRuntime.nextRunAt = at + int64(setting.BalanceIntervalMinutes)*60
	} else {
		balanceRuntime.nextRunAt = 0
	}
	balanceRuntime.mu.Unlock()
}

// GetUpstreamScheduleView returns the active schedule parameters along with
// live balance refresh timestamps.
func GetUpstreamScheduleView(now time.Time) UpstreamScheduleView {
	setting := operation_setting.GetUpstreamScheduleSetting()
	balanceRuntime.mu.Lock()
	lastAt := balanceRuntime.lastRunAt
	nextAt := balanceRuntime.nextRunAt
	balanceRuntime.mu.Unlock()

	if !setting.BalanceEnabled {
		nextAt = 0
	} else if lastAt > 0 && nextAt == 0 {
		nextAt = lastAt + int64(setting.BalanceIntervalMinutes)*60
	} else if nextAt > 0 && lastAt > 0 {
		expected := lastAt + int64(setting.BalanceIntervalMinutes)*60
		if expected < nextAt {
			nextAt = expected
		}
	}
	_ = now

	return UpstreamScheduleView{
		CheckinEnabled:         setting.CheckinEnabled,
		CheckinStartHour:       setting.CheckinStartHour,
		CheckinEndHour:         setting.CheckinEndHour,
		CheckinMaxAttempts:     setting.CheckinMaxAttempts,
		CheckinRetryMinutes:    setting.CheckinRetryMinutes,
		BalanceEnabled:         setting.BalanceEnabled,
		BalanceIntervalMinutes: setting.BalanceIntervalMinutes,
		LastBalanceAt:          lastAt,
		NextBalanceAt:          nextAt,
	}
}

var upstreamBalanceTaskOnce sync.Once

// StartUpstreamAccountBalanceTask runs the managed-account balance refresh loop
// on the master node, hot-reading schedule settings from GlobalConfig.
func StartUpstreamAccountBalanceTask() {
	upstreamBalanceTaskOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			logger.LogInfo(context.Background(), "upstream account balance task started: db-configured schedule")
			for {
				wait := runBalanceLoopStep(time.Now())
				select {
				case <-balanceWakeCh:
				case <-time.After(wait):
				}
			}
		})
	})
}

func runBalanceLoopStep(now time.Time) time.Duration {
	setting := operation_setting.GetUpstreamScheduleSetting()
	if !setting.BalanceEnabled {
		balanceRuntime.mu.Lock()
		balanceRuntime.nextRunAt = 0
		balanceRuntime.mu.Unlock()
		return time.Minute
	}

	intervalSec := int64(setting.BalanceIntervalMinutes) * 60
	balanceRuntime.mu.Lock()
	lastAt := balanceRuntime.lastRunAt
	running := balanceRuntime.running
	balanceRuntime.mu.Unlock()

	if running {
		return 15 * time.Second
	}

	if lastAt == 0 {
		if seeded := seedLastBalanceTimeFromDB(); seeded > 0 {
			lastAt = seeded
			balanceRuntime.mu.Lock()
			balanceRuntime.lastRunAt = lastAt
			balanceRuntime.mu.Unlock()
		}
	}

	nowSec := now.Unix()
	var dueAt int64
	if lastAt > 0 {
		dueAt = lastAt + intervalSec
	}
	if dueAt == 0 || nowSec >= dueAt {
		balanceRuntime.mu.Lock()
		balanceRuntime.running = true
		balanceRuntime.mu.Unlock()
		refreshAllUpstreamBalances()
		finishedAt := time.Now().Unix()
		balanceRuntime.mu.Lock()
		balanceRuntime.running = false
		balanceRuntime.lastRunAt = finishedAt
		latestSetting := operation_setting.GetUpstreamScheduleSetting()
		if latestSetting.BalanceEnabled {
			balanceRuntime.nextRunAt = finishedAt + int64(latestSetting.BalanceIntervalMinutes)*60
		} else {
			balanceRuntime.nextRunAt = 0
		}
		balanceRuntime.mu.Unlock()
		return time.Minute
	}

	balanceRuntime.mu.Lock()
	balanceRuntime.nextRunAt = dueAt
	balanceRuntime.mu.Unlock()

	wait := time.Duration(dueAt-nowSec) * time.Second
	if wait > time.Minute {
		wait = time.Minute
	}
	if wait < time.Second {
		wait = time.Second
	}
	return wait
}

func seedLastBalanceTimeFromDB() int64 {
	accounts, err := model.ListUpstreamAccounts()
	if err != nil || len(accounts) == 0 {
		return 0
	}
	var minUpdated int64
	capable := 0
	for _, account := range accounts {
		if account.Status != common.ChannelStatusEnabled && account.Status != common.ChannelStatusAutoDisabled {
			continue
		}
		plugin, ok := jsplugin.DefaultRegistry.Get(account.Plugin)
		if !ok || !plugin.HasProviderHook("buildBalanceRequest") || !plugin.HasProviderHook("parseBalance") {
			continue
		}
		capable++
		if account.BalanceTime <= 0 {
			return 0
		}
		if minUpdated == 0 || account.BalanceTime < minUpdated {
			minUpdated = account.BalanceTime
		}
	}
	if capable == 0 {
		return 0
	}
	return minUpdated
}

var upstreamCheckinTaskOnce sync.Once

// StartUpstreamAccountCheckinTask runs the plugins' scheduled hook at each
// account's planned daily moment inside the configured Beijing window.
func StartUpstreamAccountCheckinTask() {
	upstreamCheckinTaskOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			logger.LogInfo(context.Background(), "upstream account check-in task started: db-configured schedule")
			ticker := time.NewTicker(time.Minute)
			defer ticker.Stop()
			for {
				runDueUpstreamCheckins()
				select {
				case <-checkinWakeCh:
				case <-ticker.C:
				}
			}
		})
	})
}

// CheckinDueAt is the unix second the account checks in on the day of now.
// Exposed so the account page can show the planned local time.
func CheckinDueAt(account *model.UpstreamAccount, now time.Time) int64 {
	return checkinDueAtWithSetting(account, now, operation_setting.GetUpstreamScheduleSetting())
}

// checkinDueAt is kept as a helper for tests using default schedule settings.
func checkinDueAt(account *model.UpstreamAccount, now time.Time) int64 {
	return checkinDueAtWithSetting(account, now, operation_setting.GetUpstreamScheduleSetting())
}

func checkinDueAtWithSetting(account *model.UpstreamAccount, now time.Time, setting operation_setting.UpstreamScheduleSetting) int64 {
	if account == nil {
		return 0
	}
	beijing := now.UTC().Add(time.Duration(beijingOffsetSeconds) * time.Second)
	dayStart := time.Date(beijing.Year(), beijing.Month(), beijing.Day(), 0, 0, 0, 0, time.UTC).Unix() - beijingOffsetSeconds
	windowStart := int64(setting.CheckinStartHour) * 3600
	windowSeconds := int64(setting.CheckinEndHour-setting.CheckinStartHour) * 3600
	if windowSeconds < 3600 {
		windowSeconds = 3600
	}
	sum := sha256.Sum256([]byte(account.Plugin + "|" + account.AccountId + "|" + beijing.Format("2006-01-02")))
	hash := binary.BigEndian.Uint64(sum[:8])
	return dayStart + windowStart + int64(hash%uint64(windowSeconds))
}

// beijingDayOf is the Beijing calendar date of now, the day a check-in counts
// for.
func beijingDayOf(now time.Time) string {
	return now.UTC().Add(time.Duration(beijingOffsetSeconds) * time.Second).Format("2006-01-02")
}

// accountCheckinDayTruth reads the account's persisted credential checkin field
// to determine whether today's check-in has already succeeded or failed.
func accountCheckinDayTruth(account *model.UpstreamAccount, day string) (checkedToday, failedToday bool) {
	if account == nil {
		return false, false
	}
	credential, ok := jsplugin.ParseCredential(account.Credential)
	if !ok {
		return false, false
	}
	var fields map[string]any
	if common.Unmarshal(credential.Data, &fields) != nil {
		return false, false
	}
	raw, ok := fields["checkin"].(map[string]any)
	if !ok {
		return false, false
	}
	at, _ := raw["at"].(string)
	state, _ := raw["state"].(string)
	at = strings.TrimSpace(at)
	state = strings.TrimSpace(state)
	if at != day || state == "" {
		return false, false
	}
	if state == "checked" || state == "already" {
		return true, false
	}
	return false, true
}

// InspectAccountCheckinSchedule computes the authoritative per-account check-in
// schedule state for the UI and API responses.
func InspectAccountCheckinSchedule(account *model.UpstreamAccount, hasScheduledHook, checkedToday, failedToday bool, now time.Time) AccountCheckinScheduleInfo {
	if !hasScheduledHook || account == nil {
		return AccountCheckinScheduleInfo{TodayState: "unsupported"}
	}
	setting := operation_setting.GetUpstreamScheduleSetting()
	dueAt := checkinDueAtWithSetting(account, now, setting)
	day := beijingDayOf(now)
	attemptsToday, lastAt := getCheckinAttempt(account.Id, day)

	if checkedToday {
		return AccountCheckinScheduleInfo{
			DueAt:         dueAt,
			TodayState:    "checked",
			AttemptsToday: attemptsToday,
			NextAt:        0,
		}
	}

	if !setting.CheckinEnabled || account.NeedsLogin || account.Status != common.ChannelStatusEnabled {
		state := "paused"
		if failedToday {
			state = "failed"
		}
		return AccountCheckinScheduleInfo{
			DueAt:         dueAt,
			TodayState:    state,
			AttemptsToday: attemptsToday,
			NextAt:        0,
		}
	}

	effectiveAttempts := attemptsToday
	if failedToday && effectiveAttempts == 0 {
		effectiveAttempts = 1
	}
	if effectiveAttempts > 0 {
		if effectiveAttempts >= setting.CheckinMaxAttempts {
			return AccountCheckinScheduleInfo{
				DueAt:         dueAt,
				TodayState:    "failed",
				AttemptsToday: effectiveAttempts,
				NextAt:        0,
			}
		}
		retrySec := int64(setting.CheckinRetryMinutes) * 60
		nextAt := now.Unix() + retrySec
		if !lastAt.IsZero() {
			nextAt = lastAt.Unix() + retrySec
		}
		if nextAt < now.Unix() {
			nextAt = now.Unix()
		}
		return AccountCheckinScheduleInfo{
			DueAt:         dueAt,
			TodayState:    "retrying",
			AttemptsToday: effectiveAttempts,
			NextAt:        nextAt,
		}
	}

	nextAt := dueAt
	if nextAt < now.Unix() {
		nextAt = now.Unix()
	}
	return AccountCheckinScheduleInfo{
		DueAt:         dueAt,
		TodayState:    "pending",
		AttemptsToday: 0,
		NextAt:        nextAt,
	}
}

// runDueUpstreamCheckins runs the scheduled hook of every account whose
// planned moment has passed and whose attempts for the day are not spent.
func runDueUpstreamCheckins() {
	if !common.IsMasterNode {
		return
	}
	setting := operation_setting.GetUpstreamScheduleSetting()
	if !setting.CheckinEnabled {
		return
	}
	accounts, err := model.ListUpstreamAccounts()
	if err != nil {
		common.SysError(common.LogText("scheduled accounts: %v", err))
		return
	}
	now := time.Now()
	day := beijingDayOf(now)
	for _, account := range accounts {
		if !model.IsManagedUpstreamPlugin(account.Plugin) {
			continue
		}
		plugin, ok := jsplugin.DefaultRegistry.Get(account.Plugin)
		if !ok || !plugin.HasProviderHook("scheduled") {
			continue
		}
		if account.NeedsLogin || account.Status != common.ChannelStatusEnabled {
			continue
		}
		if checkedToday, _ := accountCheckinDayTruth(account, day); checkedToday {
			clearCheckinAttempt(account.Id)
			continue
		}
		if now.Unix() < checkinDueAtWithSetting(account, now, setting) {
			continue
		}
		if !claimCheckinAttempt(account.Id, day, now, setting.CheckinMaxAttempts, setting.CheckinRetryMinutes) {
			continue
		}
		target := account
		gopool.Go(func() {
			defer finishCheckinAttempt(target.Id, day, time.Now())
			ctx, cancel := context.WithTimeout(context.Background(), 70*time.Second)
			defer cancel()
			_ = runUpstreamAccountScheduled(ctx, target, "timer")
		})
	}
}

// claimCheckinAttempt reports whether this pass may run the account's hook:
// true while today's attempt budget lasts and the previous attempt's retry
// delay has passed, marking the attempt as running.
func claimCheckinAttempt(accountID int, day string, now time.Time, maxAttempts, retryMinutes int) bool {
	if maxAttempts < 1 {
		maxAttempts = 1
	}
	if retryMinutes < 1 {
		retryMinutes = 1
	}
	checkinAttempts.mu.Lock()
	defer checkinAttempts.mu.Unlock()
	attempt := checkinAttempts.byAccount[accountID]
	if attempt == nil || attempt.day != day {
		checkinAttempts.byAccount[accountID] = &checkinAttempt{day: day, count: 1, lastAt: now, running: true}
		return true
	}
	if attempt.running {
		return false
	}
	if attempt.count >= maxAttempts {
		return false
	}
	if attempt.count > 0 && now.Sub(attempt.lastAt) < time.Duration(retryMinutes)*time.Minute {
		return false
	}
	attempt.count++
	attempt.lastAt = now
	attempt.running = true
	return true
}

func finishCheckinAttempt(accountID int, day string, now time.Time) {
	checkinAttempts.mu.Lock()
	defer checkinAttempts.mu.Unlock()
	if attempt := checkinAttempts.byAccount[accountID]; attempt != nil && attempt.day == day {
		attempt.running = false
		attempt.lastAt = now
	}
}

func clearCheckinAttempt(accountID int) {
	checkinAttempts.mu.Lock()
	defer checkinAttempts.mu.Unlock()
	delete(checkinAttempts.byAccount, accountID)
}

func getCheckinAttempt(accountID int, day string) (int, time.Time) {
	checkinAttempts.mu.Lock()
	defer checkinAttempts.mu.Unlock()
	attempt := checkinAttempts.byAccount[accountID]
	if attempt == nil || attempt.day != day {
		return 0, time.Time{}
	}
	return attempt.count, attempt.lastAt
}

func refreshAllUpstreamBalances() {
	accounts, err := model.ListUpstreamAccounts()
	if err != nil {
		return
	}
	for _, account := range accounts {
		// A needs_login account is queried anyway: a credential that still
		// works heals the flag (see healStaleNeedsLogin), and a dead one costs
		// exactly one 401 per cycle. Configuration states are still skipped.
		if account.Status != common.ChannelStatusEnabled && account.Status != common.ChannelStatusAutoDisabled {
			continue
		}
		plugin, ok := jsplugin.DefaultRegistry.Get(account.Plugin)
		if !ok || !plugin.HasProviderHook("buildBalanceRequest") || !plugin.HasProviderHook("parseBalance") {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 70*time.Second)
		if balanceErr := FetchUpstreamAccountBalance(ctx, account.Id); balanceErr != nil {
			logger.LogWarn(context.Background(), common.LogText("upstream account balance refresh failed: account=%d error=%v", account.Id, balanceErr))
		}
		cancel()
	}
	RecordUpstreamBalanceRefresh(time.Now().Unix())
}

// RunUpstreamAccountScheduled runs one account's scheduled hook now, the same
// path the timer takes: the plugin's check-in and balance work, applied to the
// account row only.
func RunUpstreamAccountScheduled(ctx context.Context, accountID int) error {
	if !common.IsMasterNode {
		return nil
	}
	account := model.CachedUpstreamAccount(accountID)
	if account == nil {
		stored, err := model.GetUpstreamAccountById(accountID)
		if err != nil {
			return err
		}
		account = stored
	}
	return runUpstreamAccountScheduled(ctx, account, "timer")
}

func runUpstreamAccountScheduled(ctx context.Context, account *model.UpstreamAccount, reason string) error {
	plugin, ok := jsplugin.DefaultRegistry.Get(account.Plugin)
	if !ok || !plugin.HasProviderHook("scheduled") {
		return nil
	}
	if account.NeedsLogin {
		return nil
	}
	credential, ok := jsplugin.ParseCredential(account.Credential)
	if !ok {
		return nil
	}
	if credential.ExpiresWithin(time.Now(), PluginCredentialRequestMargin) && plugin.HasProviderHook("refresh") {
		refreshedLine, refreshErr := refreshUpstreamAccountLine(account, credential)
		if refreshErr != nil {
			if credential.ExpiresWithin(time.Now(), 0) {
				return refreshErr
			}
			logger.LogWarn(ctx, common.LogText("upstream account pre-scheduled refresh failed: account=%d error=%v", account.Id, refreshErr))
		} else if refreshedCred, ok := jsplugin.ParseCredential(refreshedLine); ok {
			credential = refreshedCred
		}
	}
	hookCtx := jsplugin.CredentialContext{
		BaseURL:    account.BaseUrl,
		Credential: credential.Data,
		Config:     json.RawMessage(account.PluginConfig),
	}
	callCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	callCtx = PluginCredentialHookContext(callCtx, plugin, account.BaseUrl, account.Proxy)
	keyStatus := "enabled"
	if account.Status == common.ChannelStatusAutoDisabled {
		keyStatus = "auto_disabled"
	}
	result, err := plugin.CallScheduled(callCtx, jsplugin.ScheduledContext{
		CredentialContext: hookCtx,
		Reason:            reason,
		KeyStatus:         keyStatus,
		DisabledReason:    account.DisabledReason,
	})
	if err != nil {
		return err
	}
	updates := map[string]any{}
	if result.Credential != nil {
		next := *credential
		next.Data = result.Credential
		line, lineErr := next.Line()
		if lineErr != nil {
			return lineErr
		}
		updates["credential"] = line
		if next.ExpiresAt > 0 {
			updates["expires_at"] = next.ExpiresAt
		}
	}
	switch result.KeyStatus {
	case "enabled":
		if account.Status == common.ChannelStatusAutoDisabled {
			updates["status"] = common.ChannelStatusEnabled
			updates["disabled_reason"] = ""
			updates["disabled_time"] = int64(0)
		}
	case "auto_disabled":
		if account.Status == common.ChannelStatusEnabled {
			updates["status"] = common.ChannelStatusAutoDisabled
			updates["disabled_reason"] = "Disabled by plugin"
			updates["disabled_time"] = common.GetTimestamp()
		}
	}
	if result.Balance != nil {
		detail := &model.ChannelBalanceDetail{BalanceResult: *result.Balance}
		if encoded, err := common.Marshal(detail); err == nil {
			updates["balance_detail"] = string(encoded)
			updates["balance_updated_time"] = common.GetTimestamp()
		}
	}
	if len(updates) > 0 {
		if err := model.UpdateUpstreamAccountFields(account.Id, updates); err != nil {
			return err
		}
	}
	// A successful check-in adds credits, so the account page's balance would
	// be stale until the next periodic refresh. Refresh it now, whenever this
	// plugin reports a balance, using the same query path as a manual refresh.
	if reason != "" && plugin.HasProviderHook("buildBalanceRequest") && plugin.HasProviderHook("parseBalance") {
		balanceCtx, balanceCancel := context.WithTimeout(ctx, 70*time.Second)
		defer balanceCancel()
		if balanceErr := FetchUpstreamAccountBalance(balanceCtx, account.Id); balanceErr != nil {
			logger.LogWarn(context.Background(), common.LogText("balance refresh after check-in failed: account=%d error=%v", account.Id, balanceErr))
		}
	}
	return nil
}
