package model

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/pkg/jsplugin"

	"gorm.io/gorm"
)

// UpstreamAccount is one account of a provider plugin. Its credential is the
// single owner of the account's tokens: channels bind accounts instead of
// storing a credential line, so a refresh rotates the tokens once.
type UpstreamAccount struct {
	Id             int    `json:"id" gorm:"primaryKey;autoIncrement"`
	Plugin         string `json:"plugin" gorm:"type:varchar(64);uniqueIndex:idx_upstream_account,priority:1"`
	AccountId      string `json:"account_id" gorm:"type:varchar(191);uniqueIndex:idx_upstream_account,priority:2"`
	Label          string `json:"label" gorm:"type:varchar(191)"`
	Credential     string `json:"-" gorm:"type:text"`
	ExpiresAt      int64  `json:"expires_at"`
	NeedsLogin     bool   `json:"needs_login"`
	Status         int    `json:"status" gorm:"default:1"`
	DisabledReason string `json:"disabled_reason,omitempty"`
	DisabledTime   int64  `json:"disabled_time,omitempty"`
	CooldownUntil  int64  `json:"cooldown_until"`
	// ModelCooldowns parks one throttled model of the account without parking
	// the account: model name -> unix second it may be requested again.
	ModelCooldowns string `json:"model_cooldowns,omitempty" gorm:"type:text"`
	Proxy          string `json:"proxy"`
	BaseUrl        string `json:"base_url"`
	PluginConfig   string `json:"plugin_config" gorm:"type:text"`
	BalanceDetail  string `json:"balance_detail" gorm:"type:text"`
	BalanceTime    int64  `json:"balance_updated_time" gorm:"column:balance_updated_time"`
	// UsageDay and UsageDayStart snapshot the remaining credits at the first
	// balance observation of a Beijing day: today's consumption is the drop
	// from that snapshot.
	UsageDay      string  `json:"usage_day,omitempty" gorm:"type:varchar(10)"`
	UsageDayStart float64 `json:"usage_day_start"`
	CreatedAt     int64   `json:"created_at"`
	UpdatedAt     int64   `json:"updated_at"`
}

func (UpstreamAccount) TableName() string { return "upstream_accounts" }

// ChannelUpstreamAccount binds a channel to an account. sort is the channel's
// polling order; all account state lives on UpstreamAccount.
type ChannelUpstreamAccount struct {
	ChannelId int `json:"channel_id" gorm:"primaryKey"`
	AccountId int `json:"account_id" gorm:"primaryKey"`
	Sort      int `json:"sort"`
}

func (ChannelUpstreamAccount) TableName() string { return "channel_upstream_accounts" }

// managedUpstreamPlugins are the provider plugins whose credentials this table
// owns. Every other type-61 channel keeps its key lines.
var managedUpstreamPlugins = map[string]bool{"workbuddy": true, "trae": true, "qoder": true}

// IsManagedUpstreamPlugin reports whether the plugin's credentials live in
// upstream_accounts.
func IsManagedUpstreamPlugin(pluginKey string) bool {
	return managedUpstreamPlugins[strings.TrimSpace(pluginKey)]
}

// ManagedUpstreamPluginKey names the managed plugin of a channel, or "".
func ManagedUpstreamPluginKey(channel *Channel) string {
	if channel == nil || channel.Type != constant.ChannelTypeTaskPlugin {
		return ""
	}
	key := channelPluginKey(channel)
	if !IsManagedUpstreamPlugin(key) {
		return ""
	}
	return key
}

var (
	upstreamAccountLock sync.RWMutex
	// upstreamAccountsById caches every account row by primary key.
	upstreamAccountsById = map[int]*UpstreamAccount{}
	// upstreamAccountsByKey indexes the same rows by plugin + "\n" + account id.
	upstreamAccountsByKey = map[string]*UpstreamAccount{}
	// channelUpstreamAccountIds lists a channel's bound accounts in sort order.
	channelUpstreamAccountIds = map[int][]int{}
)

// LoadUpstreamAccountCache reloads the account maps. It runs with the channel
// cache reload, so a node sees another node's account writes in the same
// period as its channel writes.
func LoadUpstreamAccountCache() {
	var accounts []*UpstreamAccount
	if err := DB.Find(&accounts).Error; err != nil {
		common.SysError(common.LogText("failed to load upstream accounts: %v", err))
		return
	}
	var bindings []*ChannelUpstreamAccount
	if err := DB.Order("channel_id, sort").Find(&bindings).Error; err != nil {
		common.SysError(common.LogText("failed to load channel upstream accounts: %v", err))
		return
	}
	byId := make(map[int]*UpstreamAccount, len(accounts))
	byKey := make(map[string]*UpstreamAccount, len(accounts))
	for _, account := range accounts {
		byId[account.Id] = account
		byKey[account.Plugin+"\n"+account.AccountId] = account
	}
	channelAccounts := make(map[int][]int, len(bindings))
	for _, binding := range bindings {
		channelAccounts[binding.ChannelId] = append(channelAccounts[binding.ChannelId], binding.AccountId)
	}
	upstreamAccountLock.Lock()
	upstreamAccountsById, upstreamAccountsByKey, channelUpstreamAccountIds = byId, byKey, channelAccounts
	upstreamAccountLock.Unlock()
}

// ApplyUpstreamBalance stores a balance result and rolls the day snapshot:
// on a new Beijing day the current remainder becomes the baseline that today
// consumption is measured from.
func ApplyUpstreamBalance(accountID int, result jsplugin.BalanceResult) error {
	account := CachedUpstreamAccount(accountID)
	if account == nil {
		stored, err := GetUpstreamAccountById(accountID)
		if err != nil {
			return err
		}
		account = stored
	}
	encoded, err := common.Marshal(result)
	if err != nil {
		return err
	}
	updates := map[string]any{
		"balance_detail":       string(encoded),
		"balance_updated_time": common.GetTimestamp(),
	}
	today := time.Now().In(time.FixedZone("CST", 8*3600)).Format("2006-01-02")
	// Snapshot the cumulative USED credits, not the remainder: a new package
	// can raise the remainder mid-day (check-in rewards, cycle rollover), which
	// would otherwise read as a negative day's consumption. Used only moves up.
	used := balanceUsedOf(result)
	if account.UsageDay != today {
		updates["usage_day"] = today
		updates["usage_day_start"] = used
	} else if account.UsageDayStart == 0 {
		updates["usage_day_start"] = used
	}
	return UpdateUpstreamAccountFields(accountID, updates)
}

// balanceUsedOf sums the used credits of every package, falling back to the
// first window's used value when the vendor reports no package detail.
func balanceUsedOf(result jsplugin.BalanceResult) float64 {
	if len(result.Details) > 0 {
		total := float64(0)
		for _, detail := range result.Details {
			total += detail.Used
		}
		return total
	}
	if len(result.Windows) > 0 {
		return result.Windows[0].Used
	}
	return 0
}

// balanceRemainOf reads the remaining credits of a balance result: the first
// window's remainder, else the amount.
func balanceRemainOf(result jsplugin.BalanceResult) float64 {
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

// GetUpstreamAccountById reads one account from the database.
func GetUpstreamAccountById(id int) (*UpstreamAccount, error) {
	account := &UpstreamAccount{}
	if err := DB.First(account, "id = ?", id).Error; err != nil {
		return nil, err
	}
	return account, nil
}

// CachedUpstreamAccount returns the cached account row, nil when absent.
func CachedUpstreamAccount(id int) *UpstreamAccount {
	upstreamAccountLock.RLock()
	defer upstreamAccountLock.RUnlock()
	return upstreamAccountsById[id]
}

// CachedChannelUpstreamAccounts returns a channel's bound accounts in polling
// order. A binding whose row is missing is skipped, never falling back to the
// channel key.
func CachedChannelUpstreamAccounts(channelID int) []*UpstreamAccount {
	upstreamAccountLock.RLock()
	defer upstreamAccountLock.RUnlock()
	ids := channelUpstreamAccountIds[channelID]
	accounts := make([]*UpstreamAccount, 0, len(ids))
	for _, id := range ids {
		if account, ok := upstreamAccountsById[id]; ok {
			accounts = append(accounts, account)
		}
	}
	return accounts
}

// CachedUpstreamAccountByKey looks an account up by plugin and account id.
func CachedUpstreamAccountByKey(plugin, accountId string) *UpstreamAccount {
	upstreamAccountLock.RLock()
	defer upstreamAccountLock.RUnlock()
	return upstreamAccountsByKey[plugin+"\n"+accountId]
}

func rememberUpstreamAccount(account *UpstreamAccount) {
	upstreamAccountLock.Lock()
	defer upstreamAccountLock.Unlock()
	upstreamAccountsById[account.Id] = account
	upstreamAccountsByKey[account.Plugin+"\n"+account.AccountId] = account
}

// modelCooldownsOf reads the account's per-model cooldown map.
func modelCooldownsOf(account *UpstreamAccount) map[string]int64 {
	cooldowns := map[string]int64{}
	if strings.TrimSpace(account.ModelCooldowns) == "" {
		return cooldowns
	}
	if err := json.Unmarshal([]byte(account.ModelCooldowns), &cooldowns); err != nil {
		return map[string]int64{}
	}
	return cooldowns
}

// ActiveModelCooldowns lists the account's model cooldowns that have not
// expired yet, for the account page to show which models are parked.
func ActiveModelCooldowns(account *UpstreamAccount, now int64) map[string]int64 {
	out := map[string]int64{}
	if account == nil || strings.TrimSpace(account.ModelCooldowns) == "" {
		return out
	}
	for model, until := range modelCooldownsOf(account) {
		if until > now {
			out[model] = until
		}
	}
	return out
}

// ModelCoolingDown reports the account's named model parked until a unix
// second, 0 when it is not.
func ModelCoolingDown(account *UpstreamAccount, model string) int64 {
	if model == "" || strings.TrimSpace(account.ModelCooldowns) == "" {
		return 0
	}
	cooldowns := modelCooldownsOf(account)
	until, ok := cooldowns[strings.TrimSpace(model)]
	if !ok || until <= common.GetTimestamp() {
		return 0
	}
	return until
}

// ParkModelCooldown parks one model of an account until seconds from now,
// keeping the account itself available for its other models. The in-memory
// cache is updated synchronously before the database write so an immediate
// retry on the same node skips this account without waiting for DB I/O.
func ParkModelCooldown(accountID int, model string, seconds int64) {
	if accountID <= 0 || strings.TrimSpace(model) == "" || seconds <= 0 {
		return
	}
	if seconds > 86400 {
		seconds = 86400
	}
	modelName := strings.TrimSpace(model)
	now := common.GetTimestamp()
	var encodedStr string

	upstreamAccountLock.Lock()
	account := upstreamAccountsById[accountID]
	if account == nil {
		upstreamAccountLock.Unlock()
		return
	}
	cooldowns := modelCooldownsOf(account)
	for name, until := range cooldowns {
		if until <= now {
			delete(cooldowns, name)
		}
	}
	cooldowns[modelName] = now + seconds
	encoded, err := json.Marshal(cooldowns)
	if err != nil {
		upstreamAccountLock.Unlock()
		return
	}
	encodedStr = string(encoded)
	updated := *account
	updated.ModelCooldowns = encodedStr
	updated.UpdatedAt = now
	upstreamAccountsById[accountID] = &updated
	upstreamAccountsByKey[updated.Plugin+"\n"+updated.AccountId] = &updated
	upstreamAccountLock.Unlock()

	_ = DB.Model(&UpstreamAccount{}).Where("id = ?", accountID).Updates(map[string]any{
		"model_cooldowns": encodedStr,
		"updated_at":      now,
	}).Error
}

// ParkAccountCooldownSync updates the in-memory cooldown_until immediately so
// an immediate retry skips the throttled account, then returns the new unix
// timestamp for async persistence.
func ParkAccountCooldownSync(accountID int, seconds int64) int64 {
	if accountID <= 0 || seconds <= 0 {
		return 0
	}
	if seconds > 86400 {
		seconds = 86400
	}
	now := common.GetTimestamp()
	until := now + seconds
	upstreamAccountLock.Lock()
	if account := upstreamAccountsById[accountID]; account != nil {
		updated := *account
		updated.CooldownUntil = until
		updated.UpdatedAt = now
		upstreamAccountsById[accountID] = &updated
		upstreamAccountsByKey[updated.Plugin+"\n"+updated.AccountId] = &updated
	}
	upstreamAccountLock.Unlock()
	return until
}

// ClearUpstreamAccountCooldown removes either one model cooldown or every
// active cooldown (account-level and per-model) on the account.
func ClearUpstreamAccountCooldown(accountID int, modelName string) error {
	if accountID <= 0 {
		return errors.New("account id is required")
	}
	account := CachedUpstreamAccount(accountID)
	if account == nil {
		stored, err := GetUpstreamAccountById(accountID)
		if err != nil {
			return err
		}
		account = stored
	}
	trimmed := strings.TrimSpace(modelName)
	if trimmed == "" {
		return UpdateUpstreamAccountFields(accountID, map[string]any{
			"cooldown_until":  int64(0),
			"model_cooldowns": "",
		})
	}
	cooldowns := modelCooldownsOf(account)
	delete(cooldowns, trimmed)
	now := common.GetTimestamp()
	for name, until := range cooldowns {
		if until <= now {
			delete(cooldowns, name)
		}
	}
	encoded := ""
	if len(cooldowns) > 0 {
		raw, err := json.Marshal(cooldowns)
		if err != nil {
			return err
		}
		encoded = string(raw)
	}
	return UpdateUpstreamAccountFields(accountID, map[string]any{
		"model_cooldowns": encoded,
	})
}

// SaveUpstreamAccount inserts or updates the account of a plugin and account
// id. It never writes a channel key and never creates a binding.
func SaveUpstreamAccount(account *UpstreamAccount) (*UpstreamAccount, error) {
	if account.Plugin == "" || account.AccountId == "" {
		return nil, errors.New("an upstream account needs a plugin and an account id")
	}
	stored := &UpstreamAccount{}
	err := DB.Where("plugin = ? AND account_id = ?", account.Plugin, account.AccountId).First(stored).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	now := common.GetTimestamp()
	if stored.Id == 0 {
		account.CreatedAt, account.UpdatedAt = now, now
		if account.Status == 0 {
			account.Status = common.ChannelStatusEnabled
		}
		if err := DB.Create(account).Error; err != nil {
			return nil, err
		}
		rememberUpstreamAccount(account)
		return account, nil
	}
	account.Id, account.CreatedAt = stored.Id, stored.CreatedAt
	account.UpdatedAt = now
	updates := map[string]any{
		"label": account.Label, "credential": account.Credential, "expires_at": account.ExpiresAt,
		"needs_login": account.NeedsLogin, "status": account.Status,
		"disabled_reason": account.DisabledReason, "disabled_time": account.DisabledTime,
		"cooldown_until": account.CooldownUntil, "proxy": account.Proxy,
		"base_url": account.BaseUrl, "plugin_config": account.PluginConfig,
		"updated_at": now,
	}
	if err := DB.Model(&UpstreamAccount{}).Where("id = ?", stored.Id).Updates(updates).Error; err != nil {
		return nil, err
	}
	updated := *stored
	updated.Label, updated.Credential, updated.ExpiresAt = account.Label, account.Credential, account.ExpiresAt
	updated.NeedsLogin, updated.Status, updated.DisabledReason, updated.DisabledTime = account.NeedsLogin, account.Status, account.DisabledReason, account.DisabledTime
	updated.CooldownUntil, updated.Proxy, updated.BaseUrl, updated.PluginConfig = account.CooldownUntil, account.Proxy, account.BaseUrl, account.PluginConfig
	updated.UpdatedAt = now
	rememberUpstreamAccount(&updated)
	return &updated, nil
}

// UpdateUpstreamAccountFields writes the named columns and refreshes the cache
// entry, so the next request of this node sees the change.
func UpdateUpstreamAccountFields(id int, updates map[string]any) error {
	if len(updates) == 0 {
		return nil
	}
	updates["updated_at"] = common.GetTimestamp()
	if err := DB.Model(&UpstreamAccount{}).Where("id = ?", id).Updates(updates).Error; err != nil {
		return err
	}
	if account := CachedUpstreamAccount(id); account != nil {
		updated := *account
		if value, ok := updates["label"].(string); ok {
			updated.Label = value
		}
		if value, ok := updates["credential"].(string); ok {
			updated.Credential = value
		}
		if value, ok := updates["expires_at"].(int64); ok {
			updated.ExpiresAt = value
		}
		if value, ok := updates["needs_login"].(bool); ok {
			updated.NeedsLogin = value
		}
		if value, ok := updates["status"].(int); ok {
			updated.Status = value
		}
		if value, ok := updates["disabled_reason"].(string); ok {
			updated.DisabledReason = value
		}
		if value, ok := updates["disabled_time"].(int64); ok {
			updated.DisabledTime = value
		}
		if value, ok := updates["cooldown_until"].(int64); ok {
			updated.CooldownUntil = value
		}
		if value, ok := updates["model_cooldowns"].(string); ok {
			updated.ModelCooldowns = value
		}
		if value, ok := updates["proxy"].(string); ok {
			updated.Proxy = value
		}
		if value, ok := updates["base_url"].(string); ok {
			updated.BaseUrl = value
		}
		if value, ok := updates["plugin_config"].(string); ok {
			updated.PluginConfig = value
		}
		if value, ok := updates["usage_day"].(string); ok {
			updated.UsageDay = value
		}
		if value, ok := updates["usage_day_start"].(float64); ok {
			updated.UsageDayStart = value
		}
		if value, ok := updates["balance_detail"].(string); ok {
			updated.BalanceDetail = value
		}
		if value, ok := updates["balance_updated_time"].(int64); ok {
			updated.BalanceTime = value
		}
		if value, ok := updates["updated_at"].(int64); ok {
			updated.UpdatedAt = value
		}
		rememberUpstreamAccount(&updated)
	}
	return nil
}

// BindChannelUpstreamAccount appends an account to a channel's pool without
// dropping existing bindings. Binding the same pair again is idempotent.
func BindChannelUpstreamAccount(channelID, accountID int) error {
	var created bool
	err := DB.Transaction(func(tx *gorm.DB) error {
		var existing ChannelUpstreamAccount
		err := tx.Where("channel_id = ? AND account_id = ?", channelID, accountID).First(&existing).Error
		if err == nil {
			return nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		var maxSort int
		if err := tx.Model(&ChannelUpstreamAccount{}).
			Where("channel_id = ?", channelID).
			Select("COALESCE(MAX(sort), -1)").
			Scan(&maxSort).Error; err != nil {
			return err
		}
		created = true
		return tx.Create(&ChannelUpstreamAccount{
			ChannelId: channelID,
			AccountId: accountID,
			Sort:      maxSort + 1,
		}).Error
	})
	if err != nil {
		return err
	}
	upstreamAccountLock.Lock()
	ids := channelUpstreamAccountIds[channelID]
	found := false
	for _, id := range ids {
		if id == accountID {
			found = true
			break
		}
	}
	if !found && (created || len(ids) >= 0) {
		channelUpstreamAccountIds[channelID] = append(ids, accountID)
	}
	upstreamAccountLock.Unlock()
	return nil
}

// SetChannelUpstreamAccounts atomically replaces a channel's bound account pool
// in the given order (deduplicated).
func SetChannelUpstreamAccounts(channelID int, accountIDs []int) error {
	seen := make(map[int]struct{}, len(accountIDs))
	unique := make([]int, 0, len(accountIDs))
	for _, id := range accountIDs {
		if id <= 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		unique = append(unique, id)
	}
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("channel_id = ?", channelID).Delete(&ChannelUpstreamAccount{}).Error; err != nil {
			return err
		}
		for idx, accountID := range unique {
			if err := tx.Create(&ChannelUpstreamAccount{
				ChannelId: channelID,
				AccountId: accountID,
				Sort:      idx,
			}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	upstreamAccountLock.Lock()
	if len(unique) == 0 {
		delete(channelUpstreamAccountIds, channelID)
	} else {
		channelUpstreamAccountIds[channelID] = unique
	}
	upstreamAccountLock.Unlock()
	return nil
}

// CountAvailableBoundAccounts returns how many bound upstream accounts for a
// channel are currently enabled, logged in, and not cooling down for modelName.
func CountAvailableBoundAccounts(channel *Channel, modelName string) int {
	if channel == nil {
		return 0
	}
	accounts := CachedChannelUpstreamAccounts(channel.Id)
	if len(accounts) == 0 {
		return 0
	}
	upstreamModel := channel.MappedModelName(modelName)
	now := common.GetTimestamp()
	count := 0
	for _, account := range accounts {
		if account == nil || account.NeedsLogin || account.Status != common.ChannelStatusEnabled {
			continue
		}
		if account.CooldownUntil > now {
			continue
		}
		if ModelCoolingDown(account, upstreamModel) > 0 {
			continue
		}
		count++
	}
	return count
}

// UnbindChannelUpstreamAccount removes one binding without touching the
// account or its credential.
func UnbindChannelUpstreamAccount(channelID, accountID int) error {
	if err := DB.Where("channel_id = ? AND account_id = ?", channelID, accountID).Delete(&ChannelUpstreamAccount{}).Error; err != nil {
		return err
	}
	upstreamAccountLock.Lock()
	ids := channelUpstreamAccountIds[channelID]
	kept := ids[:0]
	for _, id := range ids {
		if id != accountID {
			kept = append(kept, id)
		}
	}
	if len(kept) == 0 {
		delete(channelUpstreamAccountIds, channelID)
	} else {
		channelUpstreamAccountIds[channelID] = kept
	}
	upstreamAccountLock.Unlock()
	return nil
}

// ChannelUpstreamAccountBindings lists a channel's bindings with their sort,
// in order.
func ChannelUpstreamAccountBindings(channelID int) ([]*ChannelUpstreamAccount, error) {
	var bindings []*ChannelUpstreamAccount
	err := DB.Where("channel_id = ?", channelID).Order("sort").Find(&bindings).Error
	return bindings, err
}

// DeleteChannelUpstreamAccountBindings drops every binding of a deleted
// channel, without touching the accounts.
func DeleteChannelUpstreamAccountBindings(channelID int) {
	if err := DB.Where("channel_id = ?", channelID).Delete(&ChannelUpstreamAccount{}).Error; err != nil {
		common.SysError(common.LogText("delete channel upstream bindings: channel %d: %v", channelID, err))
		return
	}
	upstreamAccountLock.Lock()
	delete(channelUpstreamAccountIds, channelID)
	upstreamAccountLock.Unlock()
}

// ChannelUpstreamAccountBindingsOfAccount lists every binding of an account.
func ChannelUpstreamAccountBindingsOfAccount(accountID int) ([]*ChannelUpstreamAccount, error) {
	var bindings []*ChannelUpstreamAccount
	err := DB.Where("account_id = ?", accountID).Find(&bindings).Error
	return bindings, err
}

// DeleteUpstreamAccount removes the account with every binding to it. The
// caller revokes the vendor grant afterwards.
func DeleteUpstreamAccount(id int) error {
	err := DB.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("account_id = ?", id).Delete(&ChannelUpstreamAccount{}).Error; err != nil {
			return err
		}
		return tx.Delete(&UpstreamAccount{}, id).Error
	})
	if err != nil {
		return err
	}
	upstreamAccountLock.Lock()
	delete(upstreamAccountsById, id)
	for key, account := range upstreamAccountsByKey {
		if account.Id == id {
			delete(upstreamAccountsByKey, key)
		}
	}
	for channelID, ids := range channelUpstreamAccountIds {
		kept := ids[:0]
		for _, accountID := range ids {
			if accountID != id {
				kept = append(kept, accountID)
			}
		}
		if len(kept) == 0 {
			delete(channelUpstreamAccountIds, channelID)
		} else {
			channelUpstreamAccountIds[channelID] = kept
		}
	}
	upstreamAccountLock.Unlock()
	return nil
}

// ListUpstreamAccounts returns every account, newest plugin first.
func ListUpstreamAccounts() ([]*UpstreamAccount, error) {
	var accounts []*UpstreamAccount
	err := DB.Order("plugin, account_id").Find(&accounts).Error
	return accounts, err
}

// MigrateUpstreamAccounts moves credential lines of managed plugin channels
// into the account table and clears those channel keys. A channel with a line
// that is not a plugin credential is skipped with a log, so one bad channel
// cannot stop the instance.
func MigrateUpstreamAccounts() {
	var channels []*Channel
	if err := DB.Where("type = ?", constant.ChannelTypeTaskPlugin).Find(&channels).Error; err != nil {
		common.SysError(common.LogText("upstream account migration: load channels: %v", err))
		return
	}
	for _, channel := range channels {
		pluginKey := ManagedUpstreamPluginKey(channel)
		if pluginKey == "" || strings.TrimSpace(channel.Key) == "" {
			continue
		}
		lines := make([]string, 0, 4)
		for _, line := range strings.Split(strings.Trim(channel.Key, "\n"), "\n") {
			if strings.TrimSpace(line) != "" {
				lines = append(lines, line)
			}
		}
		credentials := make([]*jsplugin.Credential, 0, len(lines))
		bad := false
		for _, line := range lines {
			credential, ok := jsplugin.ParseCredential(line)
			if !ok || credential.AccountID == "" {
				bad = true
				break
			}
			credentials = append(credentials, credential)
		}
		if bad || len(credentials) == 0 {
			common.SysError(common.LogText("upstream account migration: channel %d has a mix of credentials and static keys, skipped", channel.Id))
			continue
		}
		settings := channel.GetSetting()
		pluginConfig := string(channel.GetOtherSettings().PluginConfig)
		for index, credential := range credentials {
			status := common.ChannelStatusEnabled
			reason, disabledAt := "", int64(0)
			if stored, ok := channel.ChannelInfo.MultiKeyStatusList[index]; ok {
				status = stored
				reason = channel.ChannelInfo.MultiKeyDisabledReason[index]
				disabledAt = channel.ChannelInfo.MultiKeyDisabledTime[index]
			}
			account, err := SaveUpstreamAccount(&UpstreamAccount{
				Plugin: credential.Plugin, AccountId: credential.AccountID, Label: credential.Label,
				Credential: lines[index], ExpiresAt: credential.ExpiresAt, NeedsLogin: credential.NeedsLogin,
				Status: status, DisabledReason: reason, DisabledTime: disabledAt,
				CooldownUntil: channel.ChannelInfo.MultiKeyCooldownUntil[index],
				Proxy:         settings.Proxy, BaseUrl: channel.GetBaseURL(), PluginConfig: pluginConfig,
			})
			if err != nil {
				common.SysError(common.LogText("upstream account migration: channel %d account %s: %v", channel.Id, credential.AccountID, err))
				bad = true
				break
			}
			// A channel binds one account: the first key line stays bound, the
			// rest become unbound accounts an administrator can bind elsewhere.
			if index == 0 {
				if err := BindChannelUpstreamAccount(channel.Id, account.Id); err != nil {
					common.SysError(common.LogText("upstream account migration: bind %d -> %d: %v", channel.Id, account.Id, err))
					bad = true
					break
				}
			}
		}
		if bad {
			continue
		}
		channel.Key = ""
		// One binding per channel: the multi-key machinery no longer applies.
		channel.ChannelInfo.IsMultiKey = false
		channel.ChannelInfo.MultiKeySize = 0
		channel.ChannelInfo.MultiKeyStatusList = nil
		channel.ChannelInfo.MultiKeyDisabledReason = nil
		channel.ChannelInfo.MultiKeyDisabledTime = nil
		channel.ChannelInfo.MultiKeyCooldownUntil = nil
		channel.ChannelInfo.MultiKeyPollingIndex = 0
		if err := DB.Model(&Channel{}).Where("id = ?", channel.Id).Updates(map[string]any{
			"key": "", "channel_info": channel.ChannelInfo,
		}).Error; err != nil {
			common.SysError(common.LogText("upstream account migration: clear channel %d key: %v", channel.Id, err))
		}
	}
	LoadUpstreamAccountCache()
}

// UpstreamAccountRefreshLockID is a stable negative id for the refresh lock
// of one account. Negative ids never collide with a channel id, and the hash
// keeps the MySQL lock name within its 64-character limit.
func UpstreamAccountRefreshLockID(plugin, accountId string) int {
	sum := sha256.Sum256([]byte(plugin + "\n" + accountId))
	value := int(binary.BigEndian.Uint32(sum[:4]) & 0x7fffffff)
	if value == 0 {
		value = 1
	}
	return -value
}

// sortUpstreamAccountIds keeps a binding list stable even after a sort change.
func sortUpstreamAccountIds(ids []int) {
	sort.Ints(ids)
}
