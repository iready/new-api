package kjbill

import "fmt"

const (
	CodeWindow   = "subscription_window_limit"
	CodeAccount  = "account_rate_limit"
	CodeUpstream = "upstream_rate_limit"
	CodeBalance  = "insufficient_balance"
	CodeModel    = "model_unavailable"
	CodePending  = "pending_reconciliation"
	CodeNotReady = "account_not_ready"
	CodeActive   = "subscription_already_active"
	CodeKey      = "key_not_readable"
)

// BillError 是对外错误码。RetryAt 为 0 表示没有可恢复时间。
type BillError struct {
	Code      string
	Window    string
	Metric    string
	RequestID string
	HTTP      int
	RetryAt   int64
	Msg       string
}

func (e *BillError) Error() string {
	if e.Msg != "" {
		return e.Msg
	}
	if e.Window != "" {
		return fmt.Sprintf("%s window=%s metric=%s", e.Code, e.Window, e.Metric)
	}
	return e.Code
}

func bill(code string, http int, msg string) *BillError {
	return &BillError{Code: code, HTTP: http, Msg: msg}
}
