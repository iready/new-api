package operation_setting

import "github.com/shopspring/decimal"

// YuanScale is the scale of a stored yuan amount.
const YuanScale int32 = 12

// YuanPerUSD is how many yuan one USD of model cost is worth.
func YuanPerUSD() decimal.Decimal {
	rate := decimal.NewFromFloat(USDExchangeRate)
	if rate.LessThanOrEqual(decimal.Zero) {
		return decimal.NewFromInt(1)
	}
	return rate
}

// PlanPayAmount converts a plan price stored in USD into the amount the
// customer sees and pays. A ¥10 plan is stored as 10/rate; paying it must
// charge ¥10, not the stored USD figure.
func PlanPayAmount(priceUSD float64) decimal.Decimal {
	if priceUSD <= 0 {
		return decimal.Zero
	}
	rate := decimal.NewFromFloat(GetUsdToCurrencyRate(USDExchangeRate))
	if !rate.IsPositive() {
		rate = decimal.NewFromInt(1)
	}
	return decimal.NewFromFloat(priceUSD).Mul(rate).Round(2)
}

// RoundYuan keeps a yuan amount at YuanScale.
func RoundYuan(amount decimal.Decimal) decimal.Decimal {
	return amount.Round(YuanScale)
}

// ScaleUSDQuota converts a quota computed as "1 USD = QuotaPerUnit"
// into the yuan ledger, where 1 yuan = QuotaPerUnit.
func ScaleUSDQuota(quota decimal.Decimal) decimal.Decimal {
	return quota.Mul(YuanPerUSD())
}

// ScaleUSDQuotaFloat is ScaleUSDQuota for the float billing formulas.
func ScaleUSDQuotaFloat(quota float64) float64 {
	scaled, _ := ScaleUSDQuota(decimal.NewFromFloat(quota)).Float64()
	return scaled
}
