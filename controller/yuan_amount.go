package controller

import (
	"fmt"
	"strings"

	"github.com/QuantumNous/new-api/setting/operation_setting"

	"github.com/shopspring/decimal"
)

// YuanInput is a yuan amount from JSON, kept at 12 decimal places.
// Numbers and strings are both accepted so the extra digits are not dropped.
type YuanInput struct {
	decimal.Decimal
}

func (y *YuanInput) UnmarshalJSON(b []byte) error {
	s := strings.TrimSpace(string(b))
	s = strings.Trim(s, `"`)
	if s == "" || s == "null" {
		return fmt.Errorf("金额无效")
	}
	parsed, err := decimal.NewFromString(s)
	if err != nil || parsed.IsNegative() {
		return fmt.Errorf("金额无效")
	}
	y.Decimal = operation_setting.RoundYuan(parsed)
	return nil
}
