package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestOrdinaryChannelCooldownSkipsInCachedAndUncachedSelection(t *testing.T) {
	previousDB, previousType := DB, common.MainDatabaseType()
	previousCache := common.MemoryCacheEnabled
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
		common.MemoryCacheEnabled = previousCache
		initCol()
		ResetOrdinaryChannelCooldowns()
	})

	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	sqlDB, err := database.DB()
	require.NoError(t, err)
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { require.NoError(t, sqlDB.Close()) })
	require.NoError(t, database.AutoMigrate(&Channel{}, &Ability{}))

	DB = database
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	initCol()
	ResetOrdinaryChannelCooldowns()

	ch24 := &Channel{Id: 24, Name: "OpenAI-expired", Type: constant.ChannelTypeOpenAI, Key: "old-key", Status: common.ChannelStatusEnabled, Group: "svip", Models: "gpt-cooldown-test"}
	ch23 := &Channel{Id: 23, Name: "OpenAI-ok", Type: constant.ChannelTypeOpenAI, Key: "ok-key", Status: common.ChannelStatusEnabled, Group: "svip", Models: "gpt-cooldown-test"}
	require.NoError(t, database.Create(ch24).Error)
	require.NoError(t, database.Create(ch23).Error)
	require.NoError(t, ch24.AddAbilities(database))
	require.NoError(t, ch23.AddAbilities(database))

	common.MemoryCacheEnabled = true
	InitChannelCache()
	ParkOrdinaryChannelCooldown(24, "", 300)

	for _, cached := range []bool{true, false} {
		common.MemoryCacheEnabled = cached
		picked, err := GetRandomSatisfiedChannel("svip", "gpt-cooldown-test", 0, nil)
		require.NoError(t, err)
		require.NotNil(t, picked)
		assert.Equal(t, 23, picked.Id)
	}

	// Clearing cooldown restores #24 eligibility.
	ClearOrdinaryChannelCooldown(24, "gpt-cooldown-test")
	assert.False(t, IsOrdinaryChannelCoolingDown(ch24, "gpt-cooldown-test"))
}
