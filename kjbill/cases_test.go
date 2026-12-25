package kjbill

import "testing"

func TestCases(t *testing.T) {
	for _, item := range RunCases() {
		if !item.Pass {
			t.Errorf("%s %s: %s", item.ID, item.Name, item.Detail)
		}
	}
}
