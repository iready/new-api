package kjbill

import (
	"database/sql"
	"time"

	"github.com/shopspring/decimal"
)

type AdmitRequest struct {
	RequestID      string
	CustomerID     int64
	KeyID          int64
	Model          string
	Modality       string
	TokenUpper     int64
	CostUpper      decimal.Decimal
	CostSet        bool
	CountAsPackage bool
	Async          bool
}

type SettleRequest struct {
	ActualCost   decimal.Decimal
	CostSet      bool
	ActualTokens int64
	TaskID       string
}

type Reservation struct {
	RequestID      string          `json:"request_id"`
	CustomerID     int64           `json:"customer_id"`
	KeyID          int64           `json:"key_id"`
	SubID          int64           `json:"sub_id"`
	Model          string          `json:"model"`
	Modality       string          `json:"modality"`
	PriceVersion   int             `json:"price_version"`
	UnitPrice      decimal.Decimal `json:"unit_price"`
	Unit           string          `json:"unit"`
	AdmittedAt     int64           `json:"admitted_at"`
	TokenUpper     int64           `json:"token_upper"`
	CostUpper      decimal.Decimal `json:"cost_upper"`
	SubReserved    decimal.Decimal `json:"sub_reserved"`
	WalletReserved decimal.Decimal `json:"wallet_reserved"`
	CountReserved  int             `json:"count_reserved"`
	Fallback       bool            `json:"fallback"`
	Async          bool            `json:"async"`
	Status         string          `json:"status"`
	ActualCost     decimal.Decimal `json:"actual_cost"`
	ActualTokens   int64           `json:"actual_tokens"`
	SubCharged     decimal.Decimal `json:"sub_charged"`
	WalletCharged  decimal.Decimal `json:"wallet_charged"`
	TaskID         string          `json:"task_id"`
}

type WindowUsage struct {
	Limit     int64 `json:"limit"`
	Settled   int64 `json:"settled"`
	Reserved  int64 `json:"reserved"`
	Remaining int64 `json:"remaining"`
}

type View struct {
	Enabled         bool            `json:"enabled"`
	Fallback        bool            `json:"wallet_fallback_enabled"`
	Wallet          decimal.Decimal `json:"wallet"`
	WalletAvailable decimal.Decimal `json:"wallet_available"`
	SubID           int64           `json:"sub_id"`
	Included        decimal.Decimal `json:"included"`
	SubAvailable    decimal.Decimal `json:"sub_available"`
	Start           int64           `json:"start"`
	End             int64           `json:"end"`
	RollingTokens   WindowUsage     `json:"rolling_5h_tokens"`
	RollingRequests WindowUsage     `json:"rolling_5h_requests"`
	WeekTokens      WindowUsage     `json:"week_tokens"`
	WeekRequests    WindowUsage     `json:"week_requests"`
}

type subSnap struct {
	id       int64
	included decimal.Decimal
	t5, r5   int64
	tw, rw   int64
	start    int64
	end      int64
}

func (s *Store) Admit(req AdmitRequest) (Reservation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return Reservation{}, err
	}
	res, err := s.admitTx(tx, req)
	if err != nil {
		_ = tx.Rollback()
		return Reservation{}, err
	}
	return res, tx.Commit()
}

func (s *Store) admitTx(tx *sql.Tx, req AdmitRequest) (Reservation, error) {
	if req.RequestID == "" || req.CustomerID == 0 || req.Model == "" {
		return Reservation{}, bill(CodeModel, 400, "请求号、客户和模型不能空")
	}
	if existing, ok, err := loadReservation(tx, req.RequestID); err != nil {
		return Reservation{}, err
	} else if ok {
		return existing, nil
	}
	now, err := s.dbNow(tx)
	if err != nil {
		return Reservation{}, err
	}
	var enabled, inflight, rpm, fallbackInt int
	err = tx.QueryRow(`SELECT enabled, max_inflight, rpm, wallet_fallback FROM customers WHERE id=?`, req.CustomerID).
		Scan(&enabled, &inflight, &rpm, &fallbackInt)
	if err == sql.ErrNoRows || (err == nil && (enabled == 0 || inflight < 1 || rpm < 1)) {
		return Reservation{}, bill(CodeNotReady, 403, "客户未配置并发和每分钟请求，不能调用")
	}
	if err != nil {
		return Reservation{}, err
	}
	var held int
	if err = tx.QueryRow(`SELECT COUNT(*) FROM reservations WHERE customer_id=? AND status IN ('reserved','pending')`, req.CustomerID).Scan(&held); err != nil {
		return Reservation{}, err
	}
	if held >= inflight {
		return Reservation{}, &BillError{Code: CodeAccount, HTTP: 429, Metric: "inflight", RequestID: req.RequestID, Msg: "超过客户并发"}
	}
	var recent int
	if err = tx.QueryRow(`SELECT COUNT(*) FROM reservations WHERE customer_id=? AND admitted_at>? AND admitted_at<=?`,
		req.CustomerID, now.Unix()-60, now.Unix()).Scan(&recent); err != nil {
		return Reservation{}, err
	}
	if recent >= rpm {
		return Reservation{}, &BillError{Code: CodeAccount, HTTP: 429, Metric: "rpm", RequestID: req.RequestID, Msg: "超过客户每分钟请求"}
	}
	price, err := loadOpenPrice(tx, req.Model, req.Modality)
	if err != nil {
		return Reservation{}, err
	}
	cost := req.CostUpper.Round(scale)
	if !req.CostSet {
		if price.unit == "request" {
			cost = price.amount
		} else {
			cost = price.amount.Mul(decimal.NewFromInt(req.TokenUpper)).Round(scale)
		}
	}
	if cost.Sign() < 0 || req.TokenUpper < 0 {
		return Reservation{}, bill(CodeModel, 400, "预留不能为负")
	}
	sub, err := loadActiveSub(tx, req.CustomerID, now.Unix())
	if err != nil {
		return Reservation{}, err
	}
	rows, err := loadCustomerReservations(tx, req.CustomerID)
	if err != nil {
		return Reservation{}, err
	}
	count := 0
	if req.CountAsPackage {
		count = 1
	}
	if sub != nil {
		if err = checkWindows(rows, sub, now, req.TokenUpper, count, req.RequestID); err != nil {
			return Reservation{}, err
		}
	}
	subRemain := decimal.Zero
	subID := int64(0)
	if sub != nil {
		subID = sub.id
		subRemain = subRemainOf(sub, rows)
	}
	bal, err := walletSum(tx, req.CustomerID)
	if err != nil {
		return Reservation{}, err
	}
	walletAvail := bal.Sub(walletHolds(rows))
	fallback := fallbackInt == 1
	subRes, walRes, err := split(sub != nil, fallback, subRemain, walletAvail, cost)
	if err != nil {
		if be, ok := err.(*BillError); ok {
			be.RequestID = req.RequestID
		}
		return Reservation{}, err
	}
	_, err = tx.Exec(`INSERT INTO reservations(
		request_id, customer_id, key_id, sub_id, model, modality, price_version, unit_price, unit,
		admitted_at, token_upper, cost_upper, sub_reserved, wallet_reserved, count_reserved, fallback, async, status)
		VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'reserved')`,
		req.RequestID, req.CustomerID, req.KeyID, subID, req.Model, req.Modality, price.version, formatMoney(price.amount), price.unit,
		now.Unix(), req.TokenUpper, formatMoney(cost), formatMoney(subRes), formatMoney(walRes), count, boolInt(fallback), boolInt(req.Async))
	if err != nil {
		return Reservation{}, err
	}
	return loadReservationMust(tx, req.RequestID)
}

func (s *Store) Settle(requestID string, in SettleRequest) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return err
	}
	if err = s.settleTx(tx, requestID, in); err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

func (s *Store) settleTx(tx *sql.Tx, requestID string, in SettleRequest) error {
	row, ok, err := loadReservation(tx, requestID)
	if err != nil {
		return err
	}
	if !ok {
		return bill(CodePending, 404, "没有这笔预留")
	}
	cost := in.ActualCost.Round(scale)
	if !in.CostSet {
		if row.Unit == "request" {
			if in.ActualTokens > 0 {
				cost = row.UnitPrice
			} else {
				cost = decimal.Zero
			}
		} else {
			cost = row.UnitPrice.Mul(decimal.NewFromInt(in.ActualTokens)).Round(scale)
		}
	}
	capCost := row.SubReserved.Add(row.WalletReserved)
	if cost.Cmp(capCost) > 0 {
		return bill(CodeBalance, 402, "实际金额高于预留")
	}
	if row.Status == "settled" {
		if row.ActualCost.Equal(cost) && row.ActualTokens == in.ActualTokens {
			return nil
		}
		return bill(CodePending, 409, "同一请求号的结算金额不一致")
	}
	if row.Status != "reserved" && row.Status != "pending" {
		return bill(CodePending, 409, "这笔预留不能结算")
	}
	// 非 token 模态可以在结算时才带回 token，允许高于准入预留，窗口按实际值计。
	subCharge := minMoney(row.SubReserved, cost)
	walletCharge := cost.Sub(subCharge)
	if walletCharge.Cmp(row.WalletReserved) > 0 {
		return bill(CodeBalance, 402, "钱包实际扣款高于预留")
	}
	_, err = tx.Exec(`UPDATE reservations SET status='settled', actual_cost=?, actual_tokens=?, sub_charged=?, wallet_charged=?, task_id=? WHERE request_id=?`,
		formatMoney(cost), in.ActualTokens, formatMoney(subCharge), formatMoney(walletCharge), in.TaskID, requestID)
	if err != nil {
		return err
	}
	if walletCharge.Sign() > 0 {
		now, err := s.dbNow(tx)
		if err != nil {
			return err
		}
		_, err = tx.Exec(`INSERT INTO wallet_entries(customer_id, amount, reason, operator, request_id, created_at) VALUES(?,?,?,?,?,?)`,
			row.CustomerID, formatMoney(walletCharge.Neg()), "settle", "system", requestID, now.Unix())
		if err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) Release(requestID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return err
	}
	row, ok, err := loadReservation(tx, requestID)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	if !ok || row.Status == "released" {
		_ = tx.Rollback()
		return nil
	}
	if row.Status == "pending" {
		_ = tx.Rollback()
		return bill(CodePending, 409, "待对账，不能自动退款")
	}
	if row.Status != "reserved" {
		_ = tx.Rollback()
		return bill(CodePending, 409, "已结算的预留不能释放")
	}
	_, err = tx.Exec(`UPDATE reservations SET status='released' WHERE request_id=?`, requestID)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

func (s *Store) MarkPending(requestID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`UPDATE reservations SET status='pending' WHERE request_id=? AND status='reserved'`, requestID)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 1 {
		return nil
	}
	row, ok, err := loadReservation(s.db, requestID)
	if err != nil {
		return err
	}
	if ok && row.Status == "pending" {
		return nil
	}
	return bill(CodePending, 409, "不能挂起这笔预留")
}

func (s *Store) Get(requestID string) (Reservation, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	row, ok, err := loadReservation(s.db, requestID)
	if err != nil {
		return Reservation{}, err
	}
	if !ok {
		return Reservation{}, bill(CodePending, 404, "没有这笔预留")
	}
	return row, nil
}

func (s *Store) Raise(requestID string, tokenUpper int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return err
	}
	row, ok, err := loadReservation(tx, requestID)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	if !ok || row.Status != "reserved" {
		_ = tx.Rollback()
		return bill(CodePending, 409, "只能提高仍在预留中的请求")
	}
	if tokenUpper <= row.TokenUpper {
		return tx.Commit()
	}
	extraTokens := tokenUpper - row.TokenUpper
	extraCost := decimal.Zero
	if row.Unit == "token" {
		extraCost = row.UnitPrice.Mul(decimal.NewFromInt(extraTokens)).Round(scale)
	}
	now, err := s.dbNow(tx)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	rows, err := loadCustomerReservations(tx, row.CustomerID)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	if row.SubID > 0 {
		sub, err := loadSub(tx, row.SubID)
		if err != nil {
			_ = tx.Rollback()
			return err
		}
		if err = checkWindows(rows, sub, now, extraTokens, 0, requestID); err != nil {
			_ = tx.Rollback()
			return err
		}
	}
	subRemain := decimal.Zero
	hasSub := row.SubID > 0
	if hasSub {
		sub, err := loadSub(tx, row.SubID)
		if err != nil {
			_ = tx.Rollback()
			return err
		}
		subRemain = subRemainOf(sub, rows)
	}
	bal, err := walletSum(tx, row.CustomerID)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	walletAvail := bal.Sub(walletHolds(rows))
	subRes, walRes, err := split(hasSub, row.Fallback, subRemain, walletAvail, extraCost)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	_, err = tx.Exec(`UPDATE reservations SET token_upper=?, cost_upper=?, sub_reserved=?, wallet_reserved=? WHERE request_id=?`,
		tokenUpper,
		formatMoney(row.CostUpper.Add(extraCost)),
		formatMoney(row.SubReserved.Add(subRes)),
		formatMoney(row.WalletReserved.Add(walRes)),
		requestID)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

func (s *Store) View(customerID int64) (View, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return View{}, err
	}
	defer tx.Rollback()
	now, err := s.dbNow(tx)
	if err != nil {
		return View{}, err
	}
	var enabled, fallbackInt int
	err = tx.QueryRow(`SELECT enabled, wallet_fallback FROM customers WHERE id=?`, customerID).Scan(&enabled, &fallbackInt)
	if err != nil {
		return View{}, err
	}
	rows, err := loadCustomerReservations(tx, customerID)
	if err != nil {
		return View{}, err
	}
	bal, err := walletSum(tx, customerID)
	if err != nil {
		return View{}, err
	}
	v := View{
		Enabled:         enabled == 1,
		Fallback:        fallbackInt == 1,
		Wallet:          bal,
		WalletAvailable: bal.Sub(walletHolds(rows)),
	}
	sub, err := loadActiveSub(tx, customerID, now.Unix())
	if err != nil {
		return View{}, err
	}
	if sub != nil {
		v.SubID = sub.id
		v.Included = sub.included
		v.SubAvailable = subRemainOf(sub, rows)
		v.Start = sub.start
		v.End = sub.end
		ws, we := weekBounds(now)
		v.RollingTokens = usage(rows, sub.t5, now.Unix()-18000, now.Unix(), true, true)
		v.RollingRequests = usage(rows, sub.r5, now.Unix()-18000, now.Unix(), true, false)
		v.WeekTokens = usage(rows, sub.tw, ws, we, false, true)
		v.WeekRequests = usage(rows, sub.rw, ws, we, false, false)
	}
	return v, nil
}

func (s *Store) PendingAlerts() ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	now, err := s.dbNow(tx)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(`SELECT request_id FROM reservations WHERE status='pending' AND admitted_at<=?`, now.Unix()-86400)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

type priceRow struct {
	version int
	amount  decimal.Decimal
	unit    string
}

func loadOpenPrice(tx *sql.Tx, model, modality string) (priceRow, error) {
	var version int
	var amount, unit string
	err := tx.QueryRow(`SELECT version, unit_price, unit FROM prices WHERE model=? AND modality=? AND open=1 ORDER BY version DESC LIMIT 1`,
		model, modality).Scan(&version, &amount, &unit)
	if err != nil {
		return priceRow{}, bill(CodeModel, 403, "模型未核价或未开放")
	}
	d, err := parseMoney(amount)
	if err != nil {
		return priceRow{}, err
	}
	return priceRow{version: version, amount: d, unit: unit}, nil
}

type queryRower interface {
	QueryRow(string, ...any) *sql.Row
	Query(string, ...any) (*sql.Rows, error)
}

func loadReservation(q queryRower, requestID string) (Reservation, bool, error) {
	var r Reservation
	var unitPrice, costUpper, subRes, walRes, actual, subCh, walCh string
	var fallback, async int
	err := q.QueryRow(`SELECT request_id, customer_id, key_id, sub_id, model, modality, price_version, unit_price, unit,
		admitted_at, token_upper, cost_upper, sub_reserved, wallet_reserved, count_reserved, fallback, async, status,
		actual_cost, actual_tokens, sub_charged, wallet_charged, task_id FROM reservations WHERE request_id=?`, requestID).
		Scan(&r.RequestID, &r.CustomerID, &r.KeyID, &r.SubID, &r.Model, &r.Modality, &r.PriceVersion, &unitPrice, &r.Unit,
			&r.AdmittedAt, &r.TokenUpper, &costUpper, &subRes, &walRes, &r.CountReserved, &fallback, &async, &r.Status,
			&actual, &r.ActualTokens, &subCh, &walCh, &r.TaskID)
	if err == sql.ErrNoRows {
		return Reservation{}, false, nil
	}
	if err != nil {
		return Reservation{}, false, err
	}
	r.UnitPrice, _ = parseMoney(unitPrice)
	r.CostUpper, _ = parseMoney(costUpper)
	r.SubReserved, _ = parseMoney(subRes)
	r.WalletReserved, _ = parseMoney(walRes)
	r.ActualCost, _ = parseMoney(actual)
	r.SubCharged, _ = parseMoney(subCh)
	r.WalletCharged, _ = parseMoney(walCh)
	r.Fallback = fallback == 1
	r.Async = async == 1
	return r, true, nil
}

func loadReservationMust(tx *sql.Tx, id string) (Reservation, error) {
	r, ok, err := loadReservation(tx, id)
	if err != nil {
		return Reservation{}, err
	}
	if !ok {
		return Reservation{}, bill(CodePending, 404, "预留写入后读不到")
	}
	return r, nil
}

func loadActiveSub(tx *sql.Tx, customerID, now int64) (*subSnap, error) {
	var included string
	sub := &subSnap{}
	err := tx.QueryRow(`SELECT id, included, limit_tokens_5h, limit_requests_5h, limit_tokens_week, limit_requests_week, start_at, end_at
		FROM subscriptions WHERE customer_id=? AND start_at<=? AND end_at>? ORDER BY id DESC LIMIT 1`, customerID, now, now).
		Scan(&sub.id, &included, &sub.t5, &sub.r5, &sub.tw, &sub.rw, &sub.start, &sub.end)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	sub.included, err = parseMoney(included)
	return sub, err
}

func loadSub(tx *sql.Tx, id int64) (*subSnap, error) {
	var included string
	sub := &subSnap{}
	err := tx.QueryRow(`SELECT id, included, limit_tokens_5h, limit_requests_5h, limit_tokens_week, limit_requests_week, start_at, end_at FROM subscriptions WHERE id=?`, id).
		Scan(&sub.id, &included, &sub.t5, &sub.r5, &sub.tw, &sub.rw, &sub.start, &sub.end)
	if err != nil {
		return nil, err
	}
	sub.included, err = parseMoney(included)
	return sub, err
}

func loadCustomerReservations(tx *sql.Tx, customerID int64) ([]Reservation, error) {
	rows, err := tx.Query(`SELECT request_id FROM reservations WHERE customer_id=?`, customerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	out := make([]Reservation, 0, len(ids))
	for _, id := range ids {
		r, ok, err := loadReservation(tx, id)
		if err != nil {
			return nil, err
		}
		if ok {
			out = append(out, r)
		}
	}
	return out, nil
}

func walletSum(tx *sql.Tx, customerID int64) (decimal.Decimal, error) {
	rows, err := tx.Query(`SELECT amount FROM wallet_entries WHERE customer_id=?`, customerID)
	if err != nil {
		return decimal.Zero, err
	}
	defer rows.Close()
	sum := decimal.Zero
	for rows.Next() {
		var a string
		if err = rows.Scan(&a); err != nil {
			return decimal.Zero, err
		}
		d, err := parseMoney(a)
		if err != nil {
			return decimal.Zero, err
		}
		sum = sum.Add(d)
	}
	return sum.Round(scale), rows.Err()
}

func walletHolds(rows []Reservation) decimal.Decimal {
	sum := decimal.Zero
	for _, r := range rows {
		if r.Status == "reserved" || r.Status == "pending" {
			sum = sum.Add(r.WalletReserved)
		}
	}
	return sum
}

func subRemainOf(sub *subSnap, rows []Reservation) decimal.Decimal {
	if sub == nil {
		return decimal.Zero
	}
	used := decimal.Zero
	for _, r := range rows {
		if r.SubID != sub.id {
			continue
		}
		switch r.Status {
		case "settled":
			used = used.Add(r.SubCharged)
		case "reserved", "pending":
			used = used.Add(r.SubReserved)
		}
	}
	return sub.included.Sub(used)
}

func split(hasSub, fallback bool, subRemain, walletAvail, cost decimal.Decimal) (decimal.Decimal, decimal.Decimal, error) {
	if cost.Sign() == 0 {
		return decimal.Zero, decimal.Zero, nil
	}
	if !hasSub {
		if walletAvail.Cmp(cost) < 0 {
			return decimal.Zero, decimal.Zero, bill(CodeBalance, 402, "余额不足")
		}
		return decimal.Zero, cost, nil
	}
	if !fallback {
		if subRemain.Cmp(cost) < 0 {
			return decimal.Zero, decimal.Zero, bill(CodeBalance, 402, "套餐余额不足")
		}
		return cost, decimal.Zero, nil
	}
	if subRemain.Add(walletAvail).Cmp(cost) < 0 {
		return decimal.Zero, decimal.Zero, bill(CodeBalance, 402, "套餐和钱包都不够")
	}
	subRes := minMoney(subRemain, cost)
	if subRes.Sign() < 0 {
		subRes = decimal.Zero
	}
	return subRes, cost.Sub(subRes), nil
}

func checkWindows(rows []Reservation, sub *subSnap, now time.Time, addTokens int64, addReq int, requestID string) error {
	ws, we := weekBounds(now)
	checks := []struct {
		name  string
		limit int64
		from  int64
		to    int64
		week  bool
		token bool
		add   int64
	}{
		{"rolling_5h", sub.t5, now.Unix() - 18000, now.Unix(), false, true, addTokens},
		{"rolling_5h", sub.r5, now.Unix() - 18000, now.Unix(), false, false, int64(addReq)},
		{"calendar_week", sub.tw, ws, we, true, true, addTokens},
		{"calendar_week", sub.rw, ws, we, true, false, int64(addReq)},
	}
	for _, c := range checks {
		if c.add == 0 {
			continue
		}
		u := usage(rows, c.limit, c.from, c.to, !c.week, c.token)
		if u.Settled+u.Reserved+c.add > c.limit {
			retry := int64(0)
			if !holdInWindow(rows, c.from, c.to, !c.week, c.token) {
				oldest := oldestSettled(rows, c.from, c.to, !c.week, c.token)
				if c.week {
					retry = we
				} else if oldest > 0 {
					retry = oldest + 18000
				}
			}
			metric := "requests"
			if c.token {
				metric = "tokens"
			}
			return &BillError{
				Code: CodeWindow, Window: c.name, Metric: metric, RequestID: requestID,
				HTTP: 429, RetryAt: retry,
				Msg: "超过套餐窗口限制",
			}
		}
	}
	return nil
}

func inSpan(at, from, to int64, rolling bool) bool {
	if rolling {
		return at > from && at <= to
	}
	return at >= from && at < to
}

func usage(rows []Reservation, limit, from, to int64, rolling, token bool) WindowUsage {
	u := WindowUsage{Limit: limit}
	for _, r := range rows {
		if r.Status == "released" || !inSpan(r.AdmittedAt, from, to, rolling) {
			continue
		}
		var n int64
		if token {
			if r.Status == "settled" {
				n = r.ActualTokens
			} else {
				n = r.TokenUpper
			}
		} else if r.CountReserved > 0 {
			n = 1
		}
		if r.Status == "settled" {
			u.Settled += n
		} else {
			u.Reserved += n
		}
	}
	u.Remaining = limit - u.Settled - u.Reserved
	if u.Remaining < 0 {
		u.Remaining = 0
	}
	return u
}

func holdInWindow(rows []Reservation, from, to int64, rolling, token bool) bool {
	for _, r := range rows {
		if (r.Status != "reserved" && r.Status != "pending") || !inSpan(r.AdmittedAt, from, to, rolling) {
			continue
		}
		if token && (r.TokenUpper > 0 || (r.Status == "settled" && r.ActualTokens > 0)) {
			return true
		}
		if !token && r.CountReserved > 0 {
			return true
		}
	}
	return false
}

func oldestSettled(rows []Reservation, from, to int64, rolling, token bool) int64 {
	var oldest int64
	for _, r := range rows {
		if r.Status != "settled" || !inSpan(r.AdmittedAt, from, to, rolling) {
			continue
		}
		n := r.ActualTokens
		if !token {
			if r.CountReserved == 0 {
				continue
			}
			n = 1
		}
		if n == 0 {
			continue
		}
		if oldest == 0 || r.AdmittedAt < oldest {
			oldest = r.AdmittedAt
		}
	}
	return oldest
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}
