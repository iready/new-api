package model

import (
	"testing"
	"time"
)

func TestCalendarWeekBounds(t *testing.T) {
	monday := time.Date(2026, 10, 12, 0, 0, 0, 0, beijingTime)
	start, end := calendarWeekBounds(monday.Unix())
	if start != monday.Unix() || end != monday.AddDate(0, 0, 7).Unix() {
		t.Fatalf("monday bounds = %d %d", start, end)
	}

	sunday := time.Date(2026, 10, 11, 23, 30, 0, 0, beijingTime)
	start, end = calendarWeekBounds(sunday.Unix())
	prevMonday := time.Date(2026, 10, 5, 0, 0, 0, 0, beijingTime)
	if start != prevMonday.Unix() || end != monday.Unix() {
		t.Fatalf("sunday bounds = %d %d, want %d %d", start, end, prevMonday.Unix(), monday.Unix())
	}
}
