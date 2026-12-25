package operation_setting

import "testing"

func TestValidateUpstreamScheduleSetting(t *testing.T) {
	valid := defaultUpstreamScheduleSetting()
	if err := ValidateUpstreamScheduleSetting(valid); err != nil {
		t.Fatalf("expected default setting to be valid, got %v", err)
	}

	cases := []struct {
		name   string
		mutate func(*UpstreamScheduleSetting)
	}{
		{"negative start", func(s *UpstreamScheduleSetting) { s.CheckinStartHour = -1 }},
		{"end not after start", func(s *UpstreamScheduleSetting) { s.CheckinStartHour = 10; s.CheckinEndHour = 10 }},
		{"end over 24", func(s *UpstreamScheduleSetting) { s.CheckinEndHour = 25 }},
		{"zero attempts", func(s *UpstreamScheduleSetting) { s.CheckinMaxAttempts = 0 }},
		{"too small retry", func(s *UpstreamScheduleSetting) { s.CheckinRetryMinutes = 4 }},
		{"too small balance interval", func(s *UpstreamScheduleSetting) { s.BalanceIntervalMinutes = 4 }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s := valid
			tc.mutate(&s)
			if err := ValidateUpstreamScheduleSetting(s); err == nil {
				t.Fatalf("expected error for %s", tc.name)
			}
		})
	}
}
