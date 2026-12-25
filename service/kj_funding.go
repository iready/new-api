package service

import (
	"errors"
	"fmt"

	"github.com/QuantumNous/new-api/kjbill"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/shopspring/decimal"
)

// kjFunding 在 KJ_BILLING=1 时替换整数额度预扣。
// ponytail: New API 的整数额度当作 token 上限，金额按 kjbill 价目表现算。异步失败的退款按免费失败保留请求次数。
type kjFunding struct {
	requestID string
	held      bool
	async     bool
	unit      string
	unitPrice decimal.Decimal
	reserved  decimal.Decimal
}

func (k *kjFunding) Source() string { return BillingSourceWallet }

func (k *kjFunding) PreConsume(int) error { return nil }

func (k *kjFunding) Settle(int, *model.SettlementToken) error { return nil }

func (k *kjFunding) Refund() error {
	if k == nil || !k.held || kjbill.Global() == nil {
		return nil
	}
	k.held = false
	if k.async {
		return kjbill.Global().Settle(k.requestID, kjbill.SettleRequest{CostSet: true})
	}
	return kjbill.Global().Release(k.requestID)
}

func newKJSession(info *relaycommon.RelayInfo, quota int) (*BillingSession, *types.NewAPIError) {
	st := kjbill.Global()
	if st == nil {
		return nil, types.NewError(fmt.Errorf("kj billing 未初始化"), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}
	if info.RequestId == "" {
		return nil, types.NewError(fmt.Errorf("缺少请求号"), types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
	}
	modality := "token"
	if _, ok := info.Request.(*dto.ImageRequest); ok || info.ImageRequestCount > 0 {
		modality = "request"
	}
	tokens := int64(quota)
	if tokens < 0 {
		tokens = 0
	}
	res, err := st.Admit(kjbill.AdmitRequest{
		RequestID:      info.RequestId,
		CustomerID:     int64(info.UserId),
		Model:          info.GetBillingModelName(),
		Modality:       modality,
		TokenUpper:     tokens,
		CountAsPackage: true,
		Async:          info.ForcePreConsume,
	})
	if err != nil {
		return nil, billAPIError(err)
	}
	sess := &BillingSession{
		relayInfo:        info,
		funding:          &kjFunding{requestID: res.RequestID, held: true, async: res.Async, unit: res.Unit, unitPrice: res.UnitPrice, reserved: res.SubReserved.Add(res.WalletReserved)},
		preConsumedQuota: quota,
	}
	sess.syncRelayInfo()
	return sess, nil
}

func (s *BillingSession) settleKJLocked(k *kjFunding, actualQuota int) error {
	actualTokens := int64(actualQuota)
	if actualTokens < 0 {
		actualTokens = 0
	}
	cost := k.unitPrice.Mul(decimal.NewFromInt(actualTokens)).Round(12)
	if k.unit == "request" {
		if actualTokens > 0 {
			cost = k.unitPrice
		} else {
			cost = decimal.Zero
		}
	}
	if cost.Cmp(k.reserved) > 0 {
		cost = k.reserved
	}
	err := kjbill.Global().Settle(k.requestID, kjbill.SettleRequest{
		ActualCost: cost, CostSet: true, ActualTokens: actualTokens,
	})
	if err != nil {
		return err
	}
	k.held = false
	s.settled = true
	return nil
}

func (s *BillingSession) reserveKJLocked(k *kjFunding, targetQuota int) error {
	if s.settled || s.refunded || targetQuota <= s.preConsumedQuota {
		return nil
	}
	if err := kjbill.Global().Raise(k.requestID, int64(targetQuota)); err != nil {
		return billAPIError(err)
	}
	row, err := kjbill.Global().Get(k.requestID)
	if err != nil {
		return err
	}
	k.reserved = row.SubReserved.Add(row.WalletReserved)
	s.preConsumedQuota = targetQuota
	s.syncRelayInfo()
	return nil
}

func billAPIError(err error) *types.NewAPIError {
	var be *kjbill.BillError
	if errors.As(err, &be) {
		return types.NewErrorWithStatusCode(err, types.ErrorCode(be.Code), be.HTTP, types.ErrOptionWithSkipRetry())
	}
	return types.NewError(err, types.ErrorCodeInvalidRequest, types.ErrOptionWithSkipRetry())
}
