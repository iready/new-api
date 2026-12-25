package controller

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func setupChannelFieldsBatchTest(t *testing.T) {
	t.Helper()
	previousDB, previousLogDB := model.DB, model.LOG_DB
	previousType, previousLogType := common.MainDatabaseType(), common.LogDatabaseType()
	previousMaster, previousCache, previousRedis, previousSQLite := common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled, common.SQLitePath
	t.Cleanup(func() {
		model.DB, model.LOG_DB = previousDB, previousLogDB
		common.SetDatabaseTypes(previousType, previousLogType)
		common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled, common.SQLitePath = previousMaster, previousCache, previousRedis, previousSQLite
	})
	t.Setenv("SQL_DSN", "")
	t.Setenv("LOG_SQL_DSN", "")
	common.IsMasterNode, common.MemoryCacheEnabled, common.RedisEnabled = false, false, false
	common.SQLitePath = filepath.Join(t.TempDir(), "channel-fields-batch.db")
	require.NoError(t, model.InitDB())
	database := model.DB
	sqlDB, err := database.DB()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	model.LOG_DB = database
	common.SetLogDatabaseType(common.MainDatabaseType())
	require.NoError(t, database.AutoMigrate(&model.Channel{}, &model.Ability{}, &model.User{}, &model.Log{}, &model.AuditLog{}))
	_ = os.Getenv("TEST_CHANNEL_SQL_DSN")
}

func createBatchTestChannel(t *testing.T, name, models, mapping string) *model.Channel {
	t.Helper()
	mappingCopy := mapping
	channel := &model.Channel{
		Name:         name,
		Type:         1,
		Key:          "sk-" + name,
		Status:       common.ChannelStatusEnabled,
		Models:       models,
		ModelMapping: &mappingCopy,
		Group:        "default",
	}
	require.NoError(t, model.DB.Create(channel).Error)
	return channel
}

func TestBatchUpdateChannelFieldsOverwritesBothFields(t *testing.T) {
	setupChannelFieldsBatchTest(t)
	first := createBatchTestChannel(t, "batch-first", "a,b", `{"x":"y"}`)
	second := createBatchTestChannel(t, "batch-second", "c", `{"p":"q"}`)
	untouched := createBatchTestChannel(t, "batch-untouched", "keep-me", `{"k":"v"}`)

	body := map[string]any{
		"ids":           []int{first.Id, second.Id},
		"models":        "new-a,new-b",
		"model_mapping": `{"upstream":"local"}`,
	}
	var response struct {
		Success bool
		Data    int64
	}
	recorder := modelManagementRequest(t, BatchUpdateChannelFields, http.MethodPost, "/api/channel/fields/batch", body, &response)
	require.True(t, response.Success, recorder.Body.String())
	assert.Equal(t, int64(2), response.Data)

	var reloaded []*model.Channel
	require.NoError(t, model.DB.Where("id in ?", []int{first.Id, second.Id, untouched.Id}).Order("id").Find(&reloaded).Error)
	require.Len(t, reloaded, 3)
	assert.Equal(t, "new-a,new-b", reloaded[0].Models)
	assert.Equal(t, `{"upstream":"local"}`, reloaded[0].GetModelMapping())
	assert.Equal(t, "new-a,new-b", reloaded[1].Models, "every listed channel receives the same replacement")
	assert.Equal(t, "keep-me", reloaded[2].Models, "a channel outside ids keeps its models")
	assert.Equal(t, `{"k":"v"}`, reloaded[2].GetModelMapping())
}

func TestBatchUpdateChannelFieldsLeavesOmittedFieldAlone(t *testing.T) {
	setupChannelFieldsBatchTest(t)
	channel := createBatchTestChannel(t, "batch-partial", "old-models", `{"keep":"this"}`)

	body := map[string]any{"ids": []int{channel.Id}, "models": "only-models"}
	var response struct {
		Success bool
		Data    int64
	}
	recorder := modelManagementRequest(t, BatchUpdateChannelFields, http.MethodPost, "/api/channel/fields/batch", body, &response)
	require.True(t, response.Success, recorder.Body.String())

	var reloaded model.Channel
	require.NoError(t, model.DB.First(&reloaded, channel.Id).Error)
	assert.Equal(t, "only-models", reloaded.Models)
	assert.Equal(t, `{"keep":"this"}`, reloaded.GetModelMapping(), "an omitted field is not written")
}

func TestBatchUpdateChannelFieldsRejectsInvalidInput(t *testing.T) {
	setupChannelFieldsBatchTest(t)
	channel := createBatchTestChannel(t, "batch-reject", "old", `{}`)

	cases := []struct {
		name string
		body map[string]any
	}{
		{"no ids", map[string]any{"models": "x"}},
		{"no fields", map[string]any{"ids": []int{channel.Id}}},
		{"empty models", map[string]any{"ids": []int{channel.Id}, "models": "   "}},
		{"invalid mapping json", map[string]any{"ids": []int{channel.Id}, "model_mapping": "{not json"}},
	}
	for _, tt := range cases {
		t.Run(tt.name, func(t *testing.T) {
			// Rejections answer 200 with success:false, matching every other
			// admin handler in this package.
			var response struct {
				Success bool
				Data    int64
			}
			recorder := modelManagementRequest(t, BatchUpdateChannelFields, http.MethodPost, "/api/channel/fields/batch", tt.body, &response)
			assert.Contains(t, recorder.Body.String(), `"success":false`, recorder.Body.String())
			assert.False(t, response.Success)
			assert.Zero(t, response.Data)
		})
	}

	var reloaded model.Channel
	require.NoError(t, model.DB.First(&reloaded, channel.Id).Error)
	assert.Equal(t, "old", reloaded.Models, "a rejected request writes nothing")
}

func TestBatchUpdateChannelFieldsAllowsClearingMapping(t *testing.T) {
	setupChannelFieldsBatchTest(t)
	channel := createBatchTestChannel(t, "batch-clear", "models", `{"a":"b"}`)

	body := map[string]any{"ids": []int{channel.Id}, "model_mapping": ""}
	var response struct {
		Success bool
	}
	recorder := modelManagementRequest(t, BatchUpdateChannelFields, http.MethodPost, "/api/channel/fields/batch", body, &response)
	require.True(t, response.Success, recorder.Body.String())

	var reloaded model.Channel
	require.NoError(t, model.DB.First(&reloaded, channel.Id).Error)
	assert.Equal(t, "", reloaded.GetModelMapping(), "an explicit empty mapping clears the field")
	assert.Equal(t, "models", reloaded.Models, "models are untouched when only the mapping is sent")
}

func TestBatchUpdateChannelFieldsExtendedAndZeroValues(t *testing.T) {
	setupChannelFieldsBatchTest(t)
	priority := int64(220)
	weight := uint(5)
	param := `{"temperature":1}`
	ch := createBatchTestChannel(t, "batch-ext", "m1", `{"a":"b"}`)
	ch.Priority = &priority
	ch.Weight = &weight
	ch.ParamOverride = &param
	require.NoError(t, model.DB.Save(ch).Error)

	body := map[string]any{
		"ids":            []int{ch.Id},
		"group":          "default,svip",
		"priority":       0,
		"weight":         0,
		"param_override": "",
		"auto_ban":       0,
	}
	var response struct {
		Success bool
		Data    int64
	}
	recorder := modelManagementRequest(t, BatchUpdateChannelFields, http.MethodPost, "/api/channel/fields/batch", body, &response)
	require.True(t, response.Success, recorder.Body.String())

	var reloaded model.Channel
	require.NoError(t, model.DB.First(&reloaded, ch.Id).Error)
	assert.Equal(t, "default,svip", reloaded.Group)
	assert.Equal(t, int64(0), reloaded.GetPriority())
	assert.Equal(t, 0, reloaded.GetWeight())
	assert.Empty(t, reloaded.GetParamOverride())
	assert.False(t, reloaded.GetAutoBan())
	assert.Equal(t, "m1", reloaded.Models)
	assert.Equal(t, `{"a":"b"}`, reloaded.GetModelMapping())
}
