package operation_setting

import (
	"errors"
	"strconv"
	"sync"

	"github.com/QuantumNous/new-api/setting/config"
)

// UpstreamScheduleSetting controls the upstream account periodic check-in and
// balance refresh tasks. Persisted in the options table under the
// "upstream_schedule.*" prefix so operators configure it from the UI.
type UpstreamScheduleSetting struct {
	CheckinEnabled         bool `json:"checkin_enabled"`
	CheckinStartHour       int  `json:"checkin_start_hour"`
	CheckinEndHour         int  `json:"checkin_end_hour"`
	CheckinMaxAttempts     int  `json:"checkin_max_attempts"`
	CheckinRetryMinutes    int  `json:"checkin_retry_minutes"`
	BalanceEnabled         bool `json:"balance_enabled"`
	BalanceIntervalMinutes int  `json:"balance_interval_minutes"`
}

var (
	upstreamScheduleMu      sync.RWMutex
	upstreamScheduleSetting = defaultUpstreamScheduleSetting()
)

func defaultUpstreamScheduleSetting() UpstreamScheduleSetting {
	return UpstreamScheduleSetting{
		CheckinEnabled:         true,
		CheckinStartHour:       8,
		CheckinEndHour:         22,
		CheckinMaxAttempts:     3,
		CheckinRetryMinutes:    25,
		BalanceEnabled:         true,
		BalanceIntervalMinutes: 30,
	}
}

func init() {
	config.GlobalConfig.Register("upstream_schedule", &upstreamScheduleSetting)
}

// ValidateUpstreamScheduleSetting rejects out-of-range schedule values before persistence.
func ValidateUpstreamScheduleSetting(s UpstreamScheduleSetting) error {
	if s.CheckinStartHour < 0 || s.CheckinStartHour > 23 {
		return errors.New("daily check-in start hour must be between 0 and 23")
	}
	if s.CheckinEndHour < 1 || s.CheckinEndHour > 24 || s.CheckinEndHour <= s.CheckinStartHour {
		return errors.New("daily check-in end hour must be after start hour")
	}
	if s.CheckinMaxAttempts < 1 || s.CheckinMaxAttempts > 10 {
		return errors.New("daily check-in max attempts must be between 1 and 10")
	}
	if s.CheckinRetryMinutes < 5 || s.CheckinRetryMinutes > 180 {
		return errors.New("daily check-in retry interval must be between 5 and 180 minutes")
	}
	if s.BalanceIntervalMinutes < 5 || s.BalanceIntervalMinutes > 720 {
		return errors.New("balance refresh interval must be between 5 and 720 minutes")
	}
	return nil
}

// normalizeUpstreamScheduleSetting clamps any malformed stored values to safe
// defaults so runtime scheduling never divides by zero or stalls.
func normalizeUpstreamScheduleSetting(s UpstreamScheduleSetting) UpstreamScheduleSetting {
	d := defaultUpstreamScheduleSetting()
	if s.CheckinStartHour < 0 || s.CheckinStartHour > 23 {
		s.CheckinStartHour = d.CheckinStartHour
	}
	if s.CheckinEndHour < 1 || s.CheckinEndHour > 24 || s.CheckinEndHour <= s.CheckinStartHour {
		if s.CheckinStartHour < d.CheckinEndHour {
			s.CheckinEndHour = d.CheckinEndHour
		} else {
			s.CheckinEndHour = 24
		}
	}
	if s.CheckinMaxAttempts < 1 || s.CheckinMaxAttempts > 10 {
		s.CheckinMaxAttempts = d.CheckinMaxAttempts
	}
	if s.CheckinRetryMinutes < 5 || s.CheckinRetryMinutes > 180 {
		s.CheckinRetryMinutes = d.CheckinRetryMinutes
	}
	if s.BalanceIntervalMinutes < 5 || s.BalanceIntervalMinutes > 720 {
		s.BalanceIntervalMinutes = d.BalanceIntervalMinutes
	}
	return s
}

// GetUpstreamScheduleSetting returns a normalized copy of the active schedule configuration.
func GetUpstreamScheduleSetting() UpstreamScheduleSetting {
	upstreamScheduleMu.RLock()
	copyVal := upstreamScheduleSetting
	upstreamScheduleMu.RUnlock()
	return normalizeUpstreamScheduleSetting(copyVal)
}

// SetUpstreamScheduleSetting updates the in-memory schedule setting directly (used by tests and callers).
func SetUpstreamScheduleSetting(s UpstreamScheduleSetting) {
	upstreamScheduleMu.Lock()
	upstreamScheduleSetting = normalizeUpstreamScheduleSetting(s)
	upstreamScheduleMu.Unlock()
}

// UpstreamScheduleOptionMap encodes s as options table keys under "upstream_schedule.*".
func UpstreamScheduleOptionMap(s UpstreamScheduleSetting) map[string]string {
	return map[string]string{
		"upstream_schedule.checkin_enabled":          strconv.FormatBool(s.CheckinEnabled),
		"upstream_schedule.checkin_start_hour":       strconv.Itoa(s.CheckinStartHour),
		"upstream_schedule.checkin_end_hour":         strconv.Itoa(s.CheckinEndHour),
		"upstream_schedule.checkin_max_attempts":     strconv.Itoa(s.CheckinMaxAttempts),
		"upstream_schedule.checkin_retry_minutes":    strconv.Itoa(s.CheckinRetryMinutes),
		"upstream_schedule.balance_enabled":          strconv.FormatBool(s.BalanceEnabled),
		"upstream_schedule.balance_interval_minutes": strconv.Itoa(s.BalanceIntervalMinutes),
	}
}
