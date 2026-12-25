package kjbill

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	_ "github.com/glebarez/go-sqlite"
	"github.com/shopspring/decimal"
)

// Store 是单进程账本。
// ponytail: 互斥锁加 SQLite 事务。多节点的客户行锁留到 PostgreSQL，不在这版做。
type Store struct {
	db   *sql.DB
	path string
	temp bool
	now  func() time.Time
	mu   sync.Mutex
}

func Open(path string) (*Store, error) {
	dsn := "file:" + filepath.ToSlash(path) + "?_pragma=busy_timeout(5000)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err = db.Ping(); err != nil {
		_ = db.Close()
		return nil, err
	}
	s := &Store{db: db, path: path}
	if err = s.migrate(); err != nil {
		_ = db.Close()
		return nil, err
	}
	return s, nil
}

func OpenTemp() (*Store, error) {
	f, err := os.CreateTemp("", "kjbill-*.db")
	if err != nil {
		return nil, err
	}
	name := f.Name()
	_ = f.Close()
	s, err := Open(name)
	if err != nil {
		_ = os.Remove(name)
		return nil, err
	}
	s.temp = true
	return s, nil
}

func (s *Store) Close() {
	if s == nil || s.db == nil {
		return
	}
	_ = s.db.Close()
	if s.temp {
		_ = os.Remove(s.path)
	}
}

func (s *Store) SetNow(t time.Time) {
	s.mu.Lock()
	s.now = func() time.Time { return t }
	s.mu.Unlock()
}

func (s *Store) migrate() error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS customers (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			enabled INTEGER NOT NULL,
			max_inflight INTEGER NOT NULL,
			rpm INTEGER NOT NULL,
			wallet_fallback INTEGER NOT NULL DEFAULT 0)`,
		`CREATE TABLE IF NOT EXISTS wallet_entries (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			customer_id INTEGER NOT NULL,
			amount TEXT NOT NULL,
			reason TEXT NOT NULL,
			operator TEXT NOT NULL,
			request_id TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS plans (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			title TEXT NOT NULL,
			included TEXT NOT NULL,
			limit_tokens_5h INTEGER NOT NULL,
			limit_requests_5h INTEGER NOT NULL,
			limit_tokens_week INTEGER NOT NULL,
			limit_requests_week INTEGER NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS subscriptions (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			customer_id INTEGER NOT NULL,
			plan_id INTEGER NOT NULL,
			included TEXT NOT NULL,
			limit_tokens_5h INTEGER NOT NULL,
			limit_requests_5h INTEGER NOT NULL,
			limit_tokens_week INTEGER NOT NULL,
			limit_requests_week INTEGER NOT NULL,
			start_at INTEGER NOT NULL,
			end_at INTEGER NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS api_keys (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			customer_id INTEGER NOT NULL,
			key_hash TEXT NOT NULL UNIQUE)`,
		`CREATE TABLE IF NOT EXISTS prices (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			model TEXT NOT NULL,
			modality TEXT NOT NULL,
			unit_price TEXT NOT NULL,
			unit TEXT NOT NULL,
			version INTEGER NOT NULL,
			open INTEGER NOT NULL DEFAULT 0)`,
		`CREATE TABLE IF NOT EXISTS reservations (
			request_id TEXT PRIMARY KEY,
			customer_id INTEGER NOT NULL,
			key_id INTEGER NOT NULL,
			sub_id INTEGER NOT NULL,
			model TEXT NOT NULL,
			modality TEXT NOT NULL,
			price_version INTEGER NOT NULL,
			unit_price TEXT NOT NULL,
			unit TEXT NOT NULL,
			admitted_at INTEGER NOT NULL,
			token_upper INTEGER NOT NULL,
			cost_upper TEXT NOT NULL,
			sub_reserved TEXT NOT NULL,
			wallet_reserved TEXT NOT NULL,
			count_reserved INTEGER NOT NULL,
			fallback INTEGER NOT NULL,
			async INTEGER NOT NULL,
			status TEXT NOT NULL,
			actual_cost TEXT NOT NULL DEFAULT '0.000000000000',
			actual_tokens INTEGER NOT NULL DEFAULT 0,
			sub_charged TEXT NOT NULL DEFAULT '0.000000000000',
			wallet_charged TEXT NOT NULL DEFAULT '0.000000000000',
			task_id TEXT NOT NULL DEFAULT '')`,
		`CREATE INDEX IF NOT EXISTS idx_res_customer ON reservations(customer_id, admitted_at)`,
		`CREATE INDEX IF NOT EXISTS idx_sub_customer ON subscriptions(customer_id, start_at, end_at)`,
	}
	for _, q := range stmts {
		if _, err := s.db.Exec(q); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) begin() (*sql.Tx, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(`UPDATE customers SET name=name WHERE id=0`); err != nil {
		_ = tx.Rollback()
		return nil, err
	}
	return tx, nil
}

func (s *Store) dbNow(tx *sql.Tx) (time.Time, error) {
	if s.now != nil {
		return s.now(), nil
	}
	var sec int64
	err := tx.QueryRow(`SELECT CAST(strftime('%s','now') AS INTEGER)`).Scan(&sec)
	if err != nil {
		return time.Time{}, err
	}
	return time.Unix(sec, 0).UTC(), nil
}

func (s *Store) CreateCustomer(name string, maxInflight, rpm int) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	enabled := 0
	if maxInflight > 0 && rpm > 0 {
		enabled = 1
	}
	res, err := s.db.Exec(`INSERT INTO customers(name, enabled, max_inflight, rpm, wallet_fallback) VALUES(?,?,?,?,0)`,
		name, enabled, maxInflight, rpm)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) WalletPost(customerID int64, amount decimal.Decimal, reason, operator string) error {
	if strings.TrimSpace(reason) == "" || strings.TrimSpace(operator) == "" {
		return fmt.Errorf("调账必须有原因和操作人")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return err
	}
	now, err := s.dbNow(tx)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	_, err = tx.Exec(`INSERT INTO wallet_entries(customer_id, amount, reason, operator, request_id, created_at) VALUES(?,?,?,?, '', ?)`,
		customerID, formatMoney(amount), reason, operator, now.Unix())
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

func (s *Store) WalletEntries(customerID int64) ([]decimal.Decimal, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT amount FROM wallet_entries WHERE customer_id=? ORDER BY id`, customerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []decimal.Decimal
	for rows.Next() {
		var a string
		if err = rows.Scan(&a); err != nil {
			return nil, err
		}
		d, err := parseMoney(a)
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (s *Store) CreatePlan(title, included string, tokens5h, requests5h, tokensWeek, requestsWeek int64) (int64, error) {
	money, err := parseMoney(included)
	if err != nil || money.Sign() <= 0 {
		return 0, fmt.Errorf("套餐金额必须是正数")
	}
	if tokens5h <= 0 || requests5h <= 0 || tokensWeek <= 0 || requestsWeek <= 0 {
		return 0, fmt.Errorf("四个限制都必须是正整数")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`INSERT INTO plans(title, included, limit_tokens_5h, limit_requests_5h, limit_tokens_week, limit_requests_week) VALUES(?,?,?,?,?,?)`,
		title, formatMoney(money), tokens5h, requests5h, tokensWeek, requestsWeek)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) BindPlan(customerID, planID int64) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return 0, err
	}
	rollback := func(e error) (int64, error) {
		_ = tx.Rollback()
		return 0, e
	}
	now, err := s.dbNow(tx)
	if err != nil {
		return rollback(err)
	}
	var n int
	err = tx.QueryRow(`SELECT COUNT(*) FROM subscriptions WHERE customer_id=? AND start_at<=? AND end_at>?`,
		customerID, now.Unix(), now.Unix()).Scan(&n)
	if err != nil {
		return rollback(err)
	}
	if n > 0 {
		return rollback(bill(CodeActive, 409, "已有生效套餐"))
	}
	var included string
	var t5, r5, tw, rw int64
	err = tx.QueryRow(`SELECT included, limit_tokens_5h, limit_requests_5h, limit_tokens_week, limit_requests_week FROM plans WHERE id=?`, planID).
		Scan(&included, &t5, &r5, &tw, &rw)
	if err != nil {
		return rollback(err)
	}
	end := now.Add(30 * 24 * time.Hour).Unix()
	res, err := tx.Exec(`INSERT INTO subscriptions(customer_id, plan_id, included, limit_tokens_5h, limit_requests_5h, limit_tokens_week, limit_requests_week, start_at, end_at) VALUES(?,?,?,?,?,?,?,?,?)`,
		customerID, planID, included, t5, r5, tw, rw, now.Unix(), end)
	if err != nil {
		return rollback(err)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return rollback(err)
	}
	if err = tx.Commit(); err != nil {
		return 0, err
	}
	return id, nil
}

func (s *Store) SetWalletFallback(customerID int64, on bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	v := 0
	if on {
		v = 1
	}
	_, err := s.db.Exec(`UPDATE customers SET wallet_fallback=? WHERE id=?`, v, customerID)
	return err
}

func HashKey(plain string) string {
	sum := sha256.Sum256([]byte(plain))
	return hex.EncodeToString(sum[:])
}

// DigestKey 把客户出示的明文收成摘要。已经是 64 位十六进制摘要时原样返回，避免二次哈希。
func DigestKey(key string) string {
	if len(key) == 64 && isHex(key) {
		return key
	}
	return HashKey(key)
}

func isHex(s string) bool {
	for _, c := range s {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

func (s *Store) IssueKey(customerID int64) (plain string, keyID int64, err error) {
	buf := make([]byte, 24)
	if _, err = rand.Read(buf); err != nil {
		return "", 0, err
	}
	plain = "sk-" + hex.EncodeToString(buf)
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`INSERT INTO api_keys(customer_id, key_hash) VALUES(?,?)`, customerID, HashKey(plain))
	if err != nil {
		return "", 0, err
	}
	keyID, err = res.LastInsertId()
	return plain, keyID, err
}

func (s *Store) LookupKey(plain string) (customerID, keyID int64, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	err = s.db.QueryRow(`SELECT id, customer_id FROM api_keys WHERE key_hash=?`, HashKey(plain)).Scan(&keyID, &customerID)
	return customerID, keyID, err
}

// Reveal 永远失败。客户 Key 只在创建时返回一次。
func (s *Store) Reveal(int64) (string, error) {
	return "", bill(CodeKey, 403, "客户 Key 只在创建时返回一次")
}

func (s *Store) PublishPrice(model, modality, unitPrice, unit string) (int, error) {
	price, err := parseMoney(unitPrice)
	if err != nil || price.Sign() < 0 {
		return 0, fmt.Errorf("单价无效")
	}
	if unit != "token" && unit != "request" {
		return 0, fmt.Errorf("计价单位只能是 token 或 request")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.begin()
	if err != nil {
		return 0, err
	}
	var version int
	err = tx.QueryRow(`SELECT COALESCE(MAX(version),0)+1 FROM prices WHERE model=? AND modality=?`, model, modality).Scan(&version)
	if err != nil {
		_ = tx.Rollback()
		return 0, err
	}
	_, err = tx.Exec(`INSERT INTO prices(model, modality, unit_price, unit, version, open) VALUES(?,?,?,?,?,0)`,
		model, modality, formatMoney(price), unit, version)
	if err != nil {
		_ = tx.Rollback()
		return 0, err
	}
	return version, tx.Commit()
}

func (s *Store) OpenPrice(model, modality string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`UPDATE prices SET open=1 WHERE id=(SELECT id FROM prices WHERE model=? AND modality=? ORDER BY version DESC LIMIT 1)`, model, modality)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return bill(CodeModel, 403, "没有可开放的价格")
	}
	return nil
}
