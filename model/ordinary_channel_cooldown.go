package model

import (
	"slices"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
)

type ordinaryChannelCooldownEntry struct {
	name       string
	key        string
	allUntil   int64
	modelUntil map[string]int64
}

var (
	ordinaryChannelCooldownLock sync.Mutex
	ordinaryChannelCooldowns    = map[int]*ordinaryChannelCooldownEntry{}
)

func lookupChannelForCooldown(channelID int) *Channel {
	if channelID <= 0 {
		return nil
	}
	if common.MemoryCacheEnabled {
		channelSyncLock.RLock()
		ch := channelsIDM[channelID]
		channelSyncLock.RUnlock()
		return ch
	}
	ch, err := GetChannelById(channelID, true)
	if err != nil {
		return nil
	}
	return ch
}

// ParkOrdinaryChannelCooldown records a short-term in-memory circuit-breaker
// cooldown for an ordinary single-key channel. Passing an empty modelName parks
// the entire channel across all models (e.g. quota exhaustion or expired key).
// Entries are bound to (channel.Name, channel.Key) so edits or recreated test
// channels automatically ignore stale cooldowns.
func ParkOrdinaryChannelCooldown(channelID int, modelName string, seconds int64) {
	if channelID <= 0 || seconds <= 0 {
		return
	}
	if seconds > 86400 {
		seconds = 86400
	}
	ch := lookupChannelForCooldown(channelID)
	if ch == nil || ch.ChannelInfo.IsMultiKey || ManagedUpstreamPluginKey(ch) != "" {
		return
	}
	now := common.GetTimestamp()
	until := now + seconds
	trimmedModel := strings.TrimSpace(modelName)

	ordinaryChannelCooldownLock.Lock()
	defer ordinaryChannelCooldownLock.Unlock()

	entry := ordinaryChannelCooldowns[channelID]
	if entry == nil || entry.name != ch.Name || entry.key != ch.Key {
		entry = &ordinaryChannelCooldownEntry{
			name: ch.Name,
			key:  ch.Key,
		}
		ordinaryChannelCooldowns[channelID] = entry
	}
	if entry.allUntil <= now {
		entry.allUntil = 0
	}
	for m, exp := range entry.modelUntil {
		if exp <= now {
			delete(entry.modelUntil, m)
		}
	}
	if trimmedModel == "" {
		if until > entry.allUntil {
			entry.allUntil = until
		}
		return
	}
	if entry.modelUntil == nil {
		entry.modelUntil = make(map[string]int64)
	}
	if until > entry.modelUntil[trimmedModel] {
		entry.modelUntil[trimmedModel] = until
	}
}

// ClearOrdinaryChannelCooldown lifts any matching circuit-breaker cooldown
// after a successful relay response on the channel.
func ClearOrdinaryChannelCooldown(channelID int, modelName string) {
	if channelID <= 0 {
		return
	}
	mappedModel := ""
	if trimmed := strings.TrimSpace(modelName); trimmed != "" {
		if ch := lookupChannelForCooldown(channelID); ch != nil {
			mappedModel = strings.TrimSpace(ch.MappedModelName(trimmed))
		}
	}
	trimmed := strings.TrimSpace(modelName)
	now := common.GetTimestamp()

	ordinaryChannelCooldownLock.Lock()
	defer ordinaryChannelCooldownLock.Unlock()

	entry := ordinaryChannelCooldowns[channelID]
	if entry == nil {
		return
	}
	if trimmed == "" {
		delete(ordinaryChannelCooldowns, channelID)
		return
	}
	entry.allUntil = 0
	delete(entry.modelUntil, trimmed)
	if mappedModel != "" {
		delete(entry.modelUntil, mappedModel)
	}
	for m, exp := range entry.modelUntil {
		if exp <= now {
			delete(entry.modelUntil, m)
		}
	}
	if entry.allUntil <= now && len(entry.modelUntil) == 0 {
		delete(ordinaryChannelCooldowns, channelID)
	}
}

// ResetOrdinaryChannelCooldowns clears all in-memory ordinary-channel cooldowns.
func ResetOrdinaryChannelCooldowns() {
	ordinaryChannelCooldownLock.Lock()
	defer ordinaryChannelCooldownLock.Unlock()
	ordinaryChannelCooldowns = map[int]*ordinaryChannelCooldownEntry{}
}

func pruneOrdinaryChannelCooldowns(liveChannels map[int]*Channel) {
	now := common.GetTimestamp()
	ordinaryChannelCooldownLock.Lock()
	defer ordinaryChannelCooldownLock.Unlock()
	for id, entry := range ordinaryChannelCooldowns {
		ch := liveChannels[id]
		if ch == nil || ch.Status != common.ChannelStatusEnabled || ch.ChannelInfo.IsMultiKey || ManagedUpstreamPluginKey(ch) != "" || entry.name != ch.Name || entry.key != ch.Key {
			delete(ordinaryChannelCooldowns, id)
			continue
		}
		if entry.allUntil <= now {
			entry.allUntil = 0
		}
		for m, exp := range entry.modelUntil {
			if exp <= now {
				delete(entry.modelUntil, m)
			}
		}
		if entry.allUntil <= 0 && len(entry.modelUntil) == 0 {
			delete(ordinaryChannelCooldowns, id)
		}
	}
}

// IsOrdinaryChannelCoolingDown reports whether an ordinary single-key channel
// is currently parked in the in-memory circuit breaker.
func IsOrdinaryChannelCoolingDown(ch *Channel, upstreamModel string) bool {
	if ch == nil || ch.ChannelInfo.IsMultiKey || ManagedUpstreamPluginKey(ch) != "" {
		return false
	}
	now := common.GetTimestamp()
	ordinaryChannelCooldownLock.Lock()
	defer ordinaryChannelCooldownLock.Unlock()
	entry := ordinaryChannelCooldowns[ch.Id]
	if entry == nil || entry.name != ch.Name || entry.key != ch.Key {
		return false
	}
	if entry.allUntil > now {
		return true
	}
	if trimmed := strings.TrimSpace(upstreamModel); trimmed != "" {
		if until := entry.modelUntil[trimmed]; until > now {
			return true
		}
	}
	return false
}

// CountAvailableMultiKeys returns the count of enabled, non-cooling keys on a
// multi-key channel.
func CountAvailableMultiKeys(ch *Channel) int {
	return CountUntriedAvailableMultiKeys(ch, nil)
}

// CountUntriedAvailableMultiKeys returns the count of enabled, non-cooling keys
// on a multi-key channel whose index is not present in triedIndices.
func CountUntriedAvailableMultiKeys(ch *Channel, triedIndices []int) int {
	if ch == nil || !ch.ChannelInfo.IsMultiKey {
		return 0
	}
	keys := ch.GetKeys()
	if len(keys) == 0 {
		return 0
	}
	lock := GetChannelPollingLock(ch.Id)
	lock.Lock()
	defer lock.Unlock()

	now := common.GetTimestamp()
	statusList := ch.ChannelInfo.MultiKeyStatusList
	cooldowns := ch.ChannelInfo.MultiKeyCooldownUntil
	count := 0
	for idx := range keys {
		if slices.Contains(triedIndices, idx) {
			continue
		}
		if statusList != nil {
			if status, ok := statusList[idx]; ok && status != common.ChannelStatusEnabled {
				continue
			}
		}
		if until, ok := cooldowns[idx]; ok && until > now {
			continue
		}
		count++
	}
	return count
}

// CountUntriedAvailableBoundAccounts returns how many bound upstream accounts
// for a managed plugin channel are enabled, logged in, not cooling down for
// modelName, and not already tried in this request.
func CountUntriedAvailableBoundAccounts(channel *Channel, modelName string, triedAccountIDs []int) int {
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
		if slices.Contains(triedAccountIDs, account.Id) {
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

// IsChannelReadyForSelection reports whether ch is enabled and has at least one
// non-cooling credential ready to serve modelName.
func IsChannelReadyForSelection(ch *Channel, modelName string) bool {
	if ch == nil || ch.Status != common.ChannelStatusEnabled {
		return false
	}
	if ManagedUpstreamPluginKey(ch) != "" {
		return CountAvailableBoundAccounts(ch, modelName) > 0
	}
	if ch.ChannelInfo.IsMultiKey {
		return CountAvailableMultiKeys(ch) > 0
	}
	return !IsOrdinaryChannelCoolingDown(ch, ch.MappedModelName(modelName))
}
