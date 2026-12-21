package service

import (
	"maps"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/jsplugin"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// PluginBalanceUSD is a balance result in USD for the balance column: USD as it is,
// CNY at the exchange-rate setting. ok is false for another currency, an
// unlimited result or one without an amount.
func PluginBalanceUSD(result jsplugin.BalanceResult) (balance float64, ok bool) {
	if result.Amount == nil || result.Unlimited {
		return 0, false
	}
	switch result.Currency {
	case "USD":
		return *result.Amount, true
	case "CNY":
		rate := operation_setting.USDExchangeRate
		if rate <= 0 || math.IsNaN(rate) || math.IsInf(rate, 0) {
			return 0, false
		}
		return *result.Amount / rate, true
	}
	return 0, false
}

// UpdatePluginKeyBalances merges results into the channel's per-key balance
// records and updates the USD balance when the results have one.
func UpdatePluginKeyBalances(channel *model.Channel, balances map[int]model.ChannelBalanceDetail) (*model.ChannelBalanceDetail, error) {
	return model.UpdateChannelBalanceDetail(channel.Id, func(stored *model.ChannelBalanceDetail) (*model.ChannelBalanceDetail, *float64) {
		if stored == nil {
			stored = &model.ChannelBalanceDetail{}
		}
		succeeded, failure := false, ""
		for _, index := range slices.Sorted(maps.Keys(balances)) {
			result := balances[index]
			if result.Error == "" {
				succeeded = true
			} else if failure == "" {
				failure = result.Error
			}
		}
		if !channel.ChannelInfo.IsMultiKey {
			result, ok := balances[0]
			if !ok {
				return nil, nil
			}
			if result.Error != "" {
				stored.Error = result.Error
				return stored, nil
			}
			stored = &result
		} else {
			keyCount := len(channel.GetKeys())
			keys := make(map[string]model.ChannelBalanceDetail, keyCount)
			for index, detail := range stored.Keys {
				if position, err := strconv.Atoi(index); err == nil && position >= 0 && position < keyCount {
					keys[index] = detail
				}
			}
			for index, result := range balances {
				if index < 0 || index >= keyCount {
					continue
				}
				key := strconv.Itoa(index)
				if result.Error != "" {
					detail := keys[key]
					if detail.Windows == nil {
						detail.Windows = []jsplugin.BalanceWindow{}
					}
					detail.Error = result.Error
					keys[key] = detail
				} else {
					keys[key] = result
				}
			}
			stored.Keys = keys
			stored.BalanceResult = sumPluginKeyBalances(keys)
			stored.Error = ""
			if !succeeded {
				stored.Error = failure
			}
		}
		if balance, ok := PluginBalanceUSD(stored.BalanceResult); ok && succeeded {
			return stored, &balance
		}
		return stored, nil
	})
}

// ManagedChannelBalanceDetail aggregates the stored balance details of the
// upstream accounts bound to a managed plugin channel.
func ManagedChannelBalanceDetail(channel *model.Channel) (*model.ChannelBalanceDetail, int64) {
	if channel == nil || model.ManagedUpstreamPluginKey(channel) == "" {
		return nil, 0
	}
	accounts := model.CachedChannelUpstreamAccounts(channel.Id)
	if len(accounts) == 0 {
		return nil, 0
	}
	if len(accounts) == 1 {
		account := accounts[0]
		if account == nil || strings.TrimSpace(account.BalanceDetail) == "" {
			return nil, 0
		}
		var detail model.ChannelBalanceDetail
		if err := common.Unmarshal([]byte(account.BalanceDetail), &detail); err != nil {
			return nil, 0
		}
		return &detail, account.BalanceTime
	}

	type aggregatedWindow struct {
		window              jsplugin.BalanceWindow
		hasAvailableResetAt bool
	}

	keys := make(map[string]model.ChannelBalanceDetail, len(accounts))
	windowsByKey := map[string]*aggregatedWindow{}
	var windowOrder []string
	var latestSuccessTime, latestAnyTime int64
	firstErr := ""
	for index, account := range accounts {
		if account == nil || strings.TrimSpace(account.BalanceDetail) == "" {
			continue
		}
		var parsed model.ChannelBalanceDetail
		if err := common.Unmarshal([]byte(account.BalanceDetail), &parsed); err != nil {
			continue
		}
		keys[strconv.Itoa(index)] = parsed
		if account.BalanceTime > latestAnyTime {
			latestAnyTime = account.BalanceTime
		}
		if parsed.Error == "" && account.BalanceTime > latestSuccessTime {
			latestSuccessTime = account.BalanceTime
		}
		if firstErr == "" && parsed.Error != "" {
			firstErr = parsed.Error
		}
		for _, w := range parsed.Windows {
			key := strings.ToLower(strings.TrimSpace(w.Unit)) + "\x00" + w.Name.Text("en") + "\x00" + w.Name.Text("zh")
			hasAvail := w.Limit > w.Used && w.ResetAt > 0
			entry, exists := windowsByKey[key]
			if !exists {
				windowOrder = append(windowOrder, key)
				windowsByKey[key] = &aggregatedWindow{window: w, hasAvailableResetAt: hasAvail}
				continue
			}
			entry.window.Used += w.Used
			entry.window.Limit += w.Limit
			if hasAvail {
				if !entry.hasAvailableResetAt || w.ResetAt < entry.window.ResetAt {
					entry.window.ResetAt = w.ResetAt
					entry.hasAvailableResetAt = true
				}
			} else if !entry.hasAvailableResetAt && w.ResetAt > 0 && (entry.window.ResetAt <= 0 || w.ResetAt < entry.window.ResetAt) {
				entry.window.ResetAt = w.ResetAt
			}
		}
	}
	if len(keys) == 0 {
		return nil, 0
	}

	agg := model.ChannelBalanceDetail{
		BalanceResult: sumPluginKeyBalances(keys),
		Keys:          keys,
	}
	if len(windowOrder) > 0 {
		windows := make([]jsplugin.BalanceWindow, 0, len(windowOrder))
		for _, key := range windowOrder {
			windows = append(windows, windowsByKey[key].window)
		}
		agg.Windows = windows
	}
	if agg.Amount == nil && !agg.Unlimited && len(agg.Windows) == 0 && firstErr != "" {
		agg.Error = firstErr
	}
	updatedTime := latestSuccessTime
	if updatedTime == 0 {
		updatedTime = latestAnyTime
	}
	return &agg, updatedTime
}

// sumPluginKeyBalances is a multi-key channel's own result from its keys': the sum
// of their amounts when they share one currency, unlimited when every key
// with a result is unlimited.
func sumPluginKeyBalances(keys map[string]model.ChannelBalanceDetail) jsplugin.BalanceResult {
	result := jsplugin.BalanceResult{Windows: []jsplugin.BalanceWindow{}}
	var sum float64
	counted, results, unlimited := 0, 0, 0
	for _, key := range keys {
		if key.Amount == nil && !key.Unlimited && len(key.Windows) == 0 {
			continue
		}
		results++
		if key.Unlimited {
			unlimited++
			continue
		}
		if key.Amount == nil {
			continue
		}
		if counted > 0 && key.Currency != result.Currency {
			return jsplugin.BalanceResult{Windows: []jsplugin.BalanceWindow{}}
		}
		result.Currency = key.Currency
		sum += *key.Amount
		counted++
	}
	if results > 0 && unlimited == results {
		result.Unlimited = true
		return result
	}
	if counted > 0 {
		result.Amount = &sum
	}
	return result
}
