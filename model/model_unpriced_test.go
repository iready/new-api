package model

import "testing"

func TestUnpricedCatalogTargets(t *testing.T) {
	values := map[string]map[string]any{}
	for _, key := range modelPricingOptionKeys {
		values[key] = map[string]any{}
	}
	values["ModelRatio"]["priced"] = 1.5
	values["billing_setting.billing_mode"]["expr"] = "tiered_expr"
	values["billing_setting.billing_expr"]["expr"] = `tier("base", 1)`

	rows := []*Model{
		{Id: 1, ModelName: "priced", NameRule: NameRuleExact},
		{Id: 2, ModelName: "expr", NameRule: NameRuleExact},
		{Id: 3, ModelName: "bare-meta", NameRule: NameRuleExact},
		{Id: 4, ModelName: "rule-*", NameRule: NameRulePrefix},
		{ModelName: "bare-channel", NameRule: NameRuleExact},
	}
	ids, channelNames := unpricedCatalogTargets(rows, values)
	if len(ids) != 1 || ids[0] != 3 {
		t.Fatalf("metadata ids = %v", ids)
	}
	if len(channelNames) != 1 || channelNames[0] != "bare-channel" {
		t.Fatalf("channel names = %v", channelNames)
	}
}
