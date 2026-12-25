package service

import (
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// The planned moment must land inside the configured waking window, differ
// across accounts and days, and stay stable for one account on one day so a
// restart neither re-rolls it nor checks in twice.
func TestCheckinDueAtIsAHumanMomentPerAccountPerDay(t *testing.T) {
	operation_setting.SetUpstreamScheduleSetting(operation_setting.UpstreamScheduleSetting{
		CheckinEnabled:         true,
		CheckinStartHour:       8,
		CheckinEndHour:         22,
		CheckinMaxAttempts:     3,
		CheckinRetryMinutes:    25,
		BalanceEnabled:         true,
		BalanceIntervalMinutes: 30,
	})
	now := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	accounts := []*model.UpstreamAccount{
		{Plugin: "workbuddy", AccountId: "897da66b-da12-4807-960f-4177c4317d04"},
		{Plugin: "workbuddy", AccountId: "1cdfbdc0-b381-4170-b364-19f6cf0573b4"},
		{Plugin: "trae", AccountId: "1766279377599628"},
	}
	seen := map[int64]bool{}
	for _, account := range accounts {
		at := checkinDueAt(account, now)
		if again := checkinDueAt(account, now.Add(2*time.Hour)); again != at {
			t.Fatalf("%s planned moment moved within the day: %d then %d", account.AccountId, at, again)
		}
		beijing := time.Unix(at, 0).UTC().Add(8 * time.Hour)
		hour := beijing.Hour()
		if hour < 8 || hour >= 22 {
			t.Fatalf("%s planned hour %d is outside the waking window", account.AccountId, hour)
		}
		if beijing.Format("2006-01-02") != "2026-11-28" {
			t.Fatalf("%s planned moment fell on another day: %s", account.AccountId, beijing)
		}
		seen[at] = true
	}
	if len(seen) != len(accounts) {
		t.Fatalf("accounts share a planned moment: %v", seen)
	}
	// A different day must pick a different moment for the same account.
	tomorrow := checkinDueAt(accounts[0], now.Add(24*time.Hour))
	if tomorrow == checkinDueAt(accounts[0], now) {
		t.Fatal("the same account planned the same moment on consecutive days")
	}
}

func TestCheckinDueAtRespectsCustomWindowHours(t *testing.T) {
	t.Cleanup(func() {
		operation_setting.SetUpstreamScheduleSetting(operation_setting.UpstreamScheduleSetting{
			CheckinEnabled:         true,
			CheckinStartHour:       8,
			CheckinEndHour:         22,
			CheckinMaxAttempts:     3,
			CheckinRetryMinutes:    25,
			BalanceEnabled:         true,
			BalanceIntervalMinutes: 30,
		})
	})
	operation_setting.SetUpstreamScheduleSetting(operation_setting.UpstreamScheduleSetting{
		CheckinEnabled:         true,
		CheckinStartHour:       9,
		CheckinEndHour:         12,
		CheckinMaxAttempts:     3,
		CheckinRetryMinutes:    25,
		BalanceEnabled:         true,
		BalanceIntervalMinutes: 30,
	})
	now := time.Date(2026, 12, 7, 1, 0, 0, 0, time.UTC)
	account := &model.UpstreamAccount{Plugin: "trae", AccountId: "1766279377599628"}
	at := CheckinDueAt(account, now)
	beijing := time.Unix(at, 0).UTC().Add(8 * time.Hour)
	if hour := beijing.Hour(); hour < 9 || hour >= 12 {
		t.Fatalf("expected hour in [9,12), got %d (%s)", hour, beijing)
	}
}

// A day's attempt budget must stop the hook from retrying forever.
func TestCheckinAttemptsAreCappedPerDay(t *testing.T) {
	accountID := 987654
	t.Cleanup(func() { clearCheckinAttempt(accountID) })
	day := "2026-11-28"
	now := time.Now()
	const maxAttempts = 3
	const retryMinutes = 25
	for i := 1; i <= maxAttempts; i++ {
		attemptAt := now.Add(time.Duration(i*(retryMinutes+1)) * time.Minute)
		if !claimCheckinAttempt(accountID, day, attemptAt, maxAttempts, retryMinutes) {
			t.Fatalf("attempt %d was refused inside the budget", i)
		}
		// A concurrent pass while still running must be refused.
		if claimCheckinAttempt(accountID, day, attemptAt.Add(time.Hour), maxAttempts, retryMinutes) {
			t.Fatalf("attempt %d allowed while still running", i)
		}
		finishCheckinAttempt(accountID, day, attemptAt)
	}
	if claimCheckinAttempt(accountID, day, now.Add(10*time.Hour), maxAttempts, retryMinutes) {
		t.Fatal("an attempt beyond the daily budget was allowed")
	}
	if !claimCheckinAttempt(accountID, "2026-11-29", now.Add(10*time.Hour), maxAttempts, retryMinutes) {
		t.Fatal("the next day did not reset the attempt budget")
	}
}

func TestInspectAccountCheckinScheduleTruthStates(t *testing.T) {
	t.Cleanup(func() {
		clearCheckinAttempt(777)
		operation_setting.SetUpstreamScheduleSetting(operation_setting.UpstreamScheduleSetting{
			CheckinEnabled:         true,
			CheckinStartHour:       8,
			CheckinEndHour:         22,
			CheckinMaxAttempts:     3,
			CheckinRetryMinutes:    25,
			BalanceEnabled:         true,
			BalanceIntervalMinutes: 30,
		})
	})

	account := &model.UpstreamAccount{
		Id:        777,
		Plugin:    "trae",
		AccountId: "1766279377599628",
		Status:    common.ChannelStatusEnabled,
	}
	now := time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC) // 08:00 Beijing

	if info := InspectAccountCheckinSchedule(account, false, false, false, now); info.TodayState != "unsupported" {
		t.Fatalf("expected unsupported, got %s", info.TodayState)
	}
	if info := InspectAccountCheckinSchedule(account, true, true, false, now); info.TodayState != "checked" || info.NextAt != 0 {
		t.Fatalf("expected checked with NextAt=0, got %+v", info)
	}

	operation_setting.SetUpstreamScheduleSetting(operation_setting.UpstreamScheduleSetting{
		CheckinEnabled:         true,
		CheckinStartHour:       9,
		CheckinEndHour:         22,
		CheckinMaxAttempts:     3,
		CheckinRetryMinutes:    25,
		BalanceEnabled:         true,
		BalanceIntervalMinutes: 30,
	})
	pending := InspectAccountCheckinSchedule(account, true, false, false, now)
	if pending.TodayState != "pending" || pending.NextAt != pending.DueAt {
		t.Fatalf("expected pending with NextAt==DueAt, got %+v", pending)
	}

	day := beijingDayOf(now)
	if !claimCheckinAttempt(account.Id, day, now, 3, 25) {
		t.Fatal("failed to claim attempt")
	}
	finishCheckinAttempt(account.Id, day, now)
	retrying := InspectAccountCheckinSchedule(account, true, false, true, now.Add(time.Minute))
	if retrying.TodayState != "retrying" || retrying.AttemptsToday != 1 || retrying.NextAt != now.Unix()+25*60 {
		t.Fatalf("expected retrying 1/3 with +25m NextAt, got %+v", retrying)
	}

	for i := 2; i <= 3; i++ {
		ts := now.Add(time.Duration(i*30) * time.Minute)
		if !claimCheckinAttempt(account.Id, day, ts, 3, 25) {
			t.Fatalf("failed to claim attempt %d", i)
		}
		finishCheckinAttempt(account.Id, day, ts)
	}
	failed := InspectAccountCheckinSchedule(account, true, false, true, now.Add(2*time.Hour))
	if failed.TodayState != "failed" || failed.AttemptsToday != 3 || failed.NextAt != 0 {
		t.Fatalf("expected failed after 3 attempts, got %+v", failed)
	}

	operation_setting.SetUpstreamScheduleSetting(operation_setting.UpstreamScheduleSetting{
		CheckinEnabled:         false,
		CheckinStartHour:       9,
		CheckinEndHour:         22,
		CheckinMaxAttempts:     3,
		CheckinRetryMinutes:    25,
		BalanceEnabled:         true,
		BalanceIntervalMinutes: 30,
	})
	paused := InspectAccountCheckinSchedule(account, true, false, false, now)
	if paused.TodayState != "paused" || paused.NextAt != 0 {
		t.Fatalf("expected paused when disabled, got %+v", paused)
	}
}

func TestAccountCheckinDayTruth(t *testing.T) {
	checkedAcc := &model.UpstreamAccount{
		Credential: `{"type":"plugin_credential","plugin":"trae","data":{"checkin":{"at":"2026-12-07","state":"checked","credits":100}}}`,
	}
	checked, failed := accountCheckinDayTruth(checkedAcc, "2026-12-07")
	if !checked || failed {
		t.Fatalf("expected checked=true failed=false, got checked=%v failed=%v", checked, failed)
	}

	staleFailAcc := &model.UpstreamAccount{
		Credential: `{"type":"plugin_credential","plugin":"trae","data":{"checkin":{"at":"2026-12-05","state":"failed","message":"busy"}}}`,
	}
	checked, failed = accountCheckinDayTruth(staleFailAcc, "2026-12-07")
	if checked || failed {
		t.Fatalf("expected stale failure from 12-05 not to count for 12-07, got checked=%v failed=%v", checked, failed)
	}

	todayFailAcc := &model.UpstreamAccount{
		Credential: `{"type":"plugin_credential","plugin":"trae","data":{"checkin":{"at":"2026-12-07","state":"failed","message":"busy"}}}`,
	}
	checked, failed = accountCheckinDayTruth(todayFailAcc, "2026-12-07")
	if checked || !failed {
		t.Fatalf("expected checked=false failed=true, got checked=%v failed=%v", checked, failed)
	}
}
