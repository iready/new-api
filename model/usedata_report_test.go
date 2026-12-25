package model

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestGetUsageReportAggregatesModelsChannelsAndApiKeys(t *testing.T) {
	truncateTables(t)
	require.NoError(t, DB.Create(&Channel{Id: 1, Name: "workbuddy-a"}).Error)
	require.NoError(t, DB.Create(&Channel{Id: 2, Name: "workbuddy-b"}).Error)
	require.NoError(t, DB.Create(&Token{Id: 10, UserId: 1, Key: "sk-key-10", Name: "alpha"}).Error)

	logs := []Log{
		{
			UserId: 1, Username: "alice", CreatedAt: 1000, Type: LogTypeConsume,
			ModelName: "deepseek-v4-pro", ChannelId: 1, TokenId: 10, TokenName: "",
			PromptTokens: 1000, CompletionTokens: 200, Quota: 500,
			Other: `{"cache_tokens":600}`,
		},
		{
			UserId: 1, Username: "alice", CreatedAt: 1100, Type: LogTypeConsume,
			ModelName: "deepseek-v4-pro", ChannelId: 2, TokenId: 10, TokenName: "alpha",
			PromptTokens: 500, CompletionTokens: 100, Quota: 300,
			Other: `{"cache_tokens":250}`,
		},
		{
			UserId: 2, Username: "bob", CreatedAt: 1200, Type: LogTypeConsume,
			ModelName: "glm-5.3-flash", ChannelId: 1, TokenId: 20, TokenName: "beta",
			PromptTokens: 400, CompletionTokens: 50, Quota: 100,
			Other: `{}`,
		},
		{
			// Outside range and wrong type must be ignored.
			UserId: 1, Username: "alice", CreatedAt: 500, Type: LogTypeConsume,
			ModelName: "ignored-model", ChannelId: 1, TokenId: 10, PromptTokens: 999, Quota: 999,
		},
		{
			UserId: 1, Username: "alice", CreatedAt: 1050, Type: LogTypeError,
			ModelName: "ignored-err", ChannelId: 1, TokenId: 10, PromptTokens: 999, Quota: 999,
		},
	}
	for i := range logs {
		require.NoError(t, LOG_DB.Create(&logs[i]).Error)
	}

	adminReport, err := GetUsageReport(900, 1300, "", 0, true)
	require.NoError(t, err)
	assert.Equal(t, 3, adminReport.Summary.Requests)
	assert.Equal(t, int64(1900), adminReport.Summary.PromptTokens)
	assert.Equal(t, int64(350), adminReport.Summary.CompletionTokens)
	assert.Equal(t, int64(850), adminReport.Summary.CacheTokens)
	assert.Equal(t, int64(2250), adminReport.Summary.TotalTokens)
	assert.Equal(t, int64(900), adminReport.Summary.Quota)

	require.Len(t, adminReport.Models, 2)
	assert.Equal(t, "deepseek-v4-pro", adminReport.Models[0].Label)
	assert.Equal(t, int64(800), adminReport.Models[0].Quota)
	assert.Equal(t, int64(850), adminReport.Models[0].CacheTokens)

	require.Len(t, adminReport.Channels, 2)
	assert.Equal(t, "workbuddy-a", adminReport.Channels[0].Label)
	assert.Equal(t, int64(600), adminReport.Channels[0].Quota)
	assert.Equal(t, "workbuddy-b", adminReport.Channels[1].Label)

	require.Len(t, adminReport.ApiKeys, 2)
	assert.Equal(t, "alpha", adminReport.ApiKeys[0].Label)
	assert.Equal(t, int64(800), adminReport.ApiKeys[0].Quota)
	assert.Equal(t, "beta", adminReport.ApiKeys[1].Label)

	userReport, err := GetUsageReport(900, 1300, "", 2, false)
	require.NoError(t, err)
	assert.Nil(t, userReport.Channels)
	assert.Equal(t, 1, userReport.Summary.Requests)
	assert.Equal(t, int64(100), userReport.Summary.Quota)
	require.Len(t, userReport.ApiKeys, 1)
	assert.Equal(t, "beta", userReport.ApiKeys[0].Label)
}
