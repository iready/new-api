package kjbill

import (
	"time"

	"github.com/shopspring/decimal"
)

const scale = 12

// shanghai 没有夏令时，固定东八区，避免 Windows 上缺时区库。
var shanghai = time.FixedZone("Asia/Shanghai", 8*3600)

func parseMoney(s string) (decimal.Decimal, error) {
	d, err := decimal.NewFromString(s)
	if err != nil {
		return decimal.Zero, err
	}
	return d.Round(scale), nil
}

func formatMoney(d decimal.Decimal) string {
	return d.Round(scale).StringFixed(scale)
}

func minMoney(a, b decimal.Decimal) decimal.Decimal {
	if a.Cmp(b) <= 0 {
		return a
	}
	return b
}

func weekBounds(now time.Time) (start, end int64) {
	sh := now.In(shanghai)
	wd := int(sh.Weekday())
	if wd == 0 {
		wd = 7
	}
	monday := time.Date(sh.Year(), sh.Month(), sh.Day(), 0, 0, 0, 0, shanghai).AddDate(0, 0, -(wd - 1))
	return monday.Unix(), monday.AddDate(0, 0, 7).Unix()
}
