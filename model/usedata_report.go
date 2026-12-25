package model

import (
	"fmt"
	"slices"

	"github.com/QuantumNous/new-api/common"
)

type UsageReportItem struct {
	Key              string `json:"key"`
	Label            string `json:"label"`
	ID               int    `json:"id,omitempty"`
	Requests         int    `json:"requests"`
	PromptTokens     int64  `json:"prompt_tokens"`
	CompletionTokens int64  `json:"completion_tokens"`
	CacheTokens      int64  `json:"cache_tokens"`
	TotalTokens      int64  `json:"total_tokens"`
	Quota            int64  `json:"quota"`
}

type UsageReport struct {
	Summary   UsageReportItem   `json:"summary"`
	Models    []UsageReportItem `json:"models"`
	Channels  []UsageReportItem `json:"channels,omitempty"`
	ApiKeys   []UsageReportItem `json:"api_keys"`
	StartTime int64             `json:"start_time"`
	EndTime   int64             `json:"end_time"`
}

type logOtherCachePayload struct {
	CacheTokens int64 `json:"cache_tokens"`
}

func accumulateReportItem(target *UsageReportItem, prompt, completion, cache, quota int64) {
	target.Requests++
	target.PromptTokens += prompt
	target.CompletionTokens += completion
	target.CacheTokens += cache
	target.TotalTokens += prompt + completion
	target.Quota += quota
}

func sortedReportItems(m map[string]*UsageReportItem) []UsageReportItem {
	items := make([]UsageReportItem, 0, len(m))
	for _, item := range m {
		items = append(items, *item)
	}
	slices.SortFunc(items, func(a, b UsageReportItem) int {
		if a.Quota != b.Quota {
			if a.Quota > b.Quota {
				return -1
			}
			return 1
		}
		if a.Requests != b.Requests {
			if a.Requests > b.Requests {
				return -1
			}
			return 1
		}
		if a.Label < b.Label {
			return -1
		}
		if a.Label > b.Label {
			return 1
		}
		return 0
	})
	return items
}

// GetUsageReport aggregates consume logs across models, channels (when includeChannels is true),
// and API keys for the requested unix-second range.
func GetUsageReport(startTime, endTime int64, username string, userID int, includeChannels bool) (*UsageReport, error) {
	query := LOG_DB.Model(&Log{}).
		Select("model_name, channel_id, token_id, token_name, prompt_tokens, completion_tokens, quota, other").
		Where("type = ? AND created_at >= ? AND created_at <= ?", LogTypeConsume, startTime, endTime)
	if userID > 0 {
		query = query.Where("user_id = ?", userID)
	} else if username != "" {
		query = query.Where("username = ?", username)
	}

	rows, err := query.Rows()
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	report := &UsageReport{
		Summary:   UsageReportItem{Key: "total", Label: "total"},
		StartTime: startTime,
		EndTime:   endTime,
	}
	byModel := make(map[string]*UsageReportItem)
	byChannel := make(map[string]*UsageReportItem)
	byToken := make(map[string]*UsageReportItem)
	channelIDs := make(map[int]struct{})
	tokenIDs := make(map[int]struct{})

	for rows.Next() {
		var (
			modelName        string
			channelID        int
			tokenID          int
			tokenName        string
			promptTokens     int64
			completionTokens int64
			quota            int64
			other            string
		)
		if err := rows.Scan(&modelName, &channelID, &tokenID, &tokenName, &promptTokens, &completionTokens, &quota, &other); err != nil {
			return nil, err
		}
		if promptTokens < 0 {
			promptTokens = 0
		}
		if completionTokens < 0 {
			completionTokens = 0
		}
		if quota < 0 {
			quota = 0
		}

		var cacheTokens int64
		if other != "" {
			var parsed logOtherCachePayload
			if common.UnmarshalJsonStr(other, &parsed) == nil && parsed.CacheTokens > 0 {
				cacheTokens = parsed.CacheTokens
			}
		}

		accumulateReportItem(&report.Summary, promptTokens, completionTokens, cacheTokens, quota)

		mKey := modelName
		if mKey == "" {
			mKey = "unknown"
		}
		mItem, ok := byModel[mKey]
		if !ok {
			mItem = &UsageReportItem{Key: mKey, Label: mKey}
			byModel[mKey] = mItem
		}
		accumulateReportItem(mItem, promptTokens, completionTokens, cacheTokens, quota)

		if includeChannels {
			cKey := fmt.Sprintf("ch:%d", channelID)
			cItem, ok := byChannel[cKey]
			if !ok {
				label := fmt.Sprintf("#%d", channelID)
				if channelID == 0 {
					label = "unknown"
				}
				cItem = &UsageReportItem{Key: cKey, Label: label, ID: channelID}
				byChannel[cKey] = cItem
				if channelID > 0 {
					channelIDs[channelID] = struct{}{}
				}
			}
			accumulateReportItem(cItem, promptTokens, completionTokens, cacheTokens, quota)
		}

		tKey := fmt.Sprintf("tk:%d:%s", tokenID, tokenName)
		if tokenID > 0 {
			tKey = fmt.Sprintf("tk:%d", tokenID)
		}
		tItem, ok := byToken[tKey]
		if !ok {
			label := tokenName
			if label == "" {
				if tokenID > 0 {
					label = fmt.Sprintf("#%d", tokenID)
				} else {
					label = "unknown"
				}
			}
			tItem = &UsageReportItem{Key: tKey, Label: label, ID: tokenID}
			byToken[tKey] = tItem
			if tokenID > 0 && tokenName == "" {
				tokenIDs[tokenID] = struct{}{}
			}
		} else if tItem.Label == fmt.Sprintf("#%d", tokenID) && tokenName != "" {
			tItem.Label = tokenName
		}
		accumulateReportItem(tItem, promptTokens, completionTokens, cacheTokens, quota)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	if includeChannels && len(channelIDs) > 0 {
		ids := make([]int, 0, len(channelIDs))
		for id := range channelIDs {
			ids = append(ids, id)
		}
		channelNames := make(map[int]string, len(ids))
		if common.MemoryCacheEnabled {
			for _, id := range ids {
				if ch, err := CacheGetChannel(id); err == nil && ch != nil && ch.Name != "" {
					channelNames[id] = ch.Name
				}
			}
		} else {
			var channels []struct {
				Id   int    `gorm:"column:id"`
				Name string `gorm:"column:name"`
			}
			if err := DB.Table("channels").Select("id, name").Where("id IN ?", ids).Find(&channels).Error; err == nil {
				for _, ch := range channels {
					channelNames[ch.Id] = ch.Name
				}
			}
		}
		for _, item := range byChannel {
			if name := channelNames[item.ID]; name != "" {
				item.Label = name
			}
		}
	}

	if len(tokenIDs) > 0 {
		ids := make([]int, 0, len(tokenIDs))
		for id := range tokenIDs {
			ids = append(ids, id)
		}
		var tokens []struct {
			Id   int    `gorm:"column:id"`
			Name string `gorm:"column:name"`
		}
		if err := DB.Model(&Token{}).Select("id, name").Where("id IN ?", ids).Find(&tokens).Error; err == nil {
			tokenNames := make(map[int]string, len(tokens))
			for _, tk := range tokens {
				tokenNames[tk.Id] = tk.Name
			}
			for _, item := range byToken {
				if name := tokenNames[item.ID]; name != "" && item.Label == fmt.Sprintf("#%d", item.ID) {
					item.Label = name
				}
			}
		}
	}

	report.Models = sortedReportItems(byModel)
	if includeChannels {
		report.Channels = sortedReportItems(byChannel)
	}
	report.ApiKeys = sortedReportItems(byToken)
	return report, nil
}
