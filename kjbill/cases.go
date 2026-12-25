package kjbill

import (
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/shopspring/decimal"
)

type CaseResult struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Expect string `json:"expect"`
	Pass   bool   `json:"pass"`
	Detail string `json:"detail,omitempty"`
}

type caseDef struct {
	id, name, expect string
	fn               func(*Store) error
}

func allCases() []caseDef {
	return []caseDef{
		{"F01", "不能叠两份有效套餐", "第二份绑定拒绝，时长 30×24 小时", caseF01},
		{"F02", "两把 Key 共用钱包和窗口", "第二把 Key 撞上共享请求窗口", caseF02},
		{"F03", "滚动 5 小时切边", "17999 秒拒绝并给出恢复时间，18000 秒放行", caseF03},
		{"F04", "北京时间周一 00:00 切周", "新的一周放行，周用量不含上一周", caseF04},
		{"F05", "过期套餐按原预留结算", "未用套餐额度不进钱包，新套餐不继承旧扣费", caseF05},
		{"F06", "钱包回退默认关闭", "打开后同一笔拆成套餐+钱包，关掉不影响已预留", caseF06},
		{"F07", "最后一笔额度并发", "两笔同时准入只有一笔成功", caseF07},
		{"F08", "按实际用量结算", "退回未用预留，窗口按实际 token 计", caseF08},
		{"F09", "异步免费失败与轮询", "退钱留次数；轮询不计套餐次数", caseF09},
		{"F10", "改价不改旧请求", "已准入请求保持原价格版本", caseF10},
		{"F11", "12 位小数", "四舍五入后流水合计等于余额，旧流水不被改写", caseF11},
		{"F12", "Key 只显示一次", "库里只有摘要，Reveal 失败", caseF12},
		{"F13", "未开放模型", "没开放价格时拒绝，开放后可准入", caseF13},
		{"F14", "窗口恢复时间", "还有未结算预留时不给恢复时间", caseF14},
		{"F15", "未知结果挂起", "不能自动退款，满 24 小时可列出", caseF15},
		{"F16", "请求号幂等", "重复准入不双扣，同额结算可重入", caseF16},
		{"F17", "未配置不能调用", "并发或每分钟请求未配置时拒绝", caseF17},
		{"F18", "错误码互不相同", "六个对外错误码彼此不同", caseF18},
		{"F19", "非 token 带回 token", "结算带回的 token 计入窗口", caseF19},
		{"F20", "加预留沿用旧单价", "提额不用新价格", caseF20},
	}
}

func ListCases() []CaseResult {
	list := allCases()
	out := make([]CaseResult, 0, len(list))
	for _, c := range list {
		out = append(out, CaseResult{ID: c.id, Name: c.name, Expect: c.expect})
	}
	return out
}

func RunCases() []CaseResult {
	return RunCaseIDs(nil)
}

func RunCaseIDs(ids []string) []CaseResult {
	want := map[string]bool{}
	for _, id := range ids {
		if id != "" {
			want[id] = true
		}
	}
	list := allCases()
	out := make([]CaseResult, 0, len(list))
	for _, c := range list {
		if len(want) > 0 && !want[c.id] {
			continue
		}
		item := CaseResult{ID: c.id, Name: c.name, Expect: c.expect}
		s, err := OpenTemp()
		if err != nil {
			item.Detail = err.Error()
			out = append(out, item)
			continue
		}
		err = c.fn(s)
		s.Close()
		if err != nil {
			item.Detail = err.Error()
		} else {
			item.Pass = true
		}
		out = append(out, item)
	}
	return out
}

func codeOf(err error) string {
	var be *BillError
	if errors.As(err, &be) {
		return be.Code
	}
	return ""
}

func retryOf(err error) int64 {
	var be *BillError
	if errors.As(err, &be) {
		return be.RetryAt
	}
	return -1
}

func metricOf(err error) string {
	var be *BillError
	if errors.As(err, &be) {
		return be.Metric
	}
	return ""
}

func dec(s string) decimal.Decimal {
	d, err := parseMoney(s)
	if err != nil {
		panic(err)
	}
	return d
}

type fx struct {
	cust int64
	key  int64
}

func prep(s *Store, at time.Time, included string, lim [4]int64, wallet string, fallback bool) (fx, error) {
	s.SetNow(at)
	cust, err := s.CreateCustomer("c", 100, 100)
	if err != nil {
		return fx{}, err
	}
	if wallet != "" && !dec(wallet).IsZero() {
		if err = s.WalletPost(cust, dec(wallet), "seed", "admin"); err != nil {
			return fx{}, err
		}
	}
	if _, err = s.PublishPrice("m", "token", "0.01", "token"); err != nil {
		return fx{}, err
	}
	if err = s.OpenPrice("m", "token"); err != nil {
		return fx{}, err
	}
	plan, err := s.CreatePlan("p", included, lim[0], lim[1], lim[2], lim[3])
	if err != nil {
		return fx{}, err
	}
	if _, err = s.BindPlan(cust, plan); err != nil {
		return fx{}, err
	}
	if fallback {
		if err = s.SetWalletFallback(cust, true); err != nil {
			return fx{}, err
		}
	}
	_, key, err := s.IssueKey(cust)
	if err != nil {
		return fx{}, err
	}
	return fx{cust: cust, key: key}, nil
}

func admit(s *Store, id string, cust, key int64, tokens int64, cost string, count bool) (Reservation, error) {
	return s.Admit(AdmitRequest{
		RequestID: id, CustomerID: cust, KeyID: key, Model: "m", Modality: "token",
		TokenUpper: tokens, CostUpper: dec(cost), CostSet: true, CountAsPackage: count,
	})
}

func caseF01(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "10", [4]int64{1000, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	plan2, err := s.CreatePlan("p2", "10", 1000, 1000, 1000, 1000)
	if err != nil {
		return err
	}
	if _, err = s.BindPlan(fx.cust, plan2); codeOf(err) != CodeActive {
		return fmt.Errorf("第二份套餐应拒绝，得到 %v", err)
	}
	v, err := s.View(fx.cust)
	if err != nil {
		return err
	}
	if v.End-v.Start != int64((30*24*time.Hour)/time.Second) {
		return fmt.Errorf("时长=%d", v.End-v.Start)
	}
	s.SetNow(time.Unix(v.End-1, 0))
	v, err = s.View(fx.cust)
	if err != nil || v.SubID == 0 {
		return fmt.Errorf("到期前一秒仍应有效")
	}
	s.SetNow(time.Unix(v.End, 0))
	v, err = s.View(fx.cust)
	if err != nil || v.SubID != 0 {
		return fmt.Errorf("到期当秒应失效")
	}
	return nil
}

func caseF02(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "10", [4]int64{1000, 1, 1000, 1000}, "5", false)
	if err != nil {
		return err
	}
	plain2, key2, err := s.IssueKey(fx.cust)
	if err != nil {
		return err
	}
	c1, _, err := s.LookupKey(plain2)
	if err != nil || c1 != fx.cust {
		return fmt.Errorf("第二把 Key 应属于同一客户")
	}
	if _, err = admit(s, "a", fx.cust, fx.key, 1, "1", true); err != nil {
		return err
	}
	_, err = admit(s, "b", fx.cust, key2, 1, "1", true)
	if codeOf(err) != CodeWindow || metricOf(err) != "requests" {
		return fmt.Errorf("第二把 Key 应撞上共享窗口，得到 %v", err)
	}
	return nil
}

func caseF03(s *Store) error {
	t0 := int64(1_700_000_000)
	fx, err := prep(s, time.Unix(t0, 0).UTC(), "100", [4]int64{100, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	if _, err = admit(s, "a", fx.cust, fx.key, 100, "1", true); err != nil {
		return err
	}
	if err = s.Settle("a", SettleRequest{ActualCost: dec("1"), CostSet: true, ActualTokens: 100}); err != nil {
		return err
	}
	s.SetNow(time.Unix(t0+17999, 0))
	_, err = admit(s, "b", fx.cust, fx.key, 1, "1", true)
	if codeOf(err) != CodeWindow || metricOf(err) != "tokens" || retryOf(err) != t0+18000 {
		return fmt.Errorf("17999 秒应拒绝并给出恢复时间，得到 %v retry=%d", err, retryOf(err))
	}
	s.SetNow(time.Unix(t0+18000, 0))
	if _, err = admit(s, "c", fx.cust, fx.key, 1, "1", true); err != nil {
		return fmt.Errorf("18000 秒应放行: %v", err)
	}
	return nil
}

func caseF04(s *Store) error {
	monday := time.Date(2026, 9, 28, 0, 0, 0, 0, shanghai)
	sunday := monday.Add(-time.Second)
	fx, err := prep(s, sunday, "100", [4]int64{1000, 1000, 10, 1000}, "", false)
	if err != nil {
		return err
	}
	if _, err = admit(s, "sun", fx.cust, fx.key, 10, "1", true); err != nil {
		return err
	}
	if err = s.Settle("sun", SettleRequest{ActualCost: dec("1"), CostSet: true, ActualTokens: 10}); err != nil {
		return err
	}
	s.SetNow(monday)
	if _, err = admit(s, "mon", fx.cust, fx.key, 10, "1", true); err != nil {
		return fmt.Errorf("新的一周应放行: %v", err)
	}
	if err = s.Settle("mon", SettleRequest{ActualCost: dec("1"), CostSet: true, ActualTokens: 10}); err != nil {
		return err
	}
	v, err := s.View(fx.cust)
	if err != nil {
		return err
	}
	if v.WeekTokens.Settled != 10 || v.RollingTokens.Settled != 20 {
		return fmt.Errorf("周=%d 滚动=%d", v.WeekTokens.Settled, v.RollingTokens.Settled)
	}
	return nil
}

func caseF05(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "10", [4]int64{1000, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	if _, err = admit(s, "r1", fx.cust, fx.key, 1, "10", true); err != nil {
		return err
	}
	if err = s.Release("r1"); err != nil {
		return err
	}
	v, err := s.View(fx.cust)
	if err != nil || !v.SubAvailable.Equal(dec("10")) || !v.Wallet.IsZero() {
		return fmt.Errorf("释放后套餐应回到 10，钱包仍为 0")
	}
	if _, err = admit(s, "r2", fx.cust, fx.key, 1, "10", true); err != nil {
		return err
	}
	s.SetNow(time.Unix(v.End, 0))
	if err = s.Settle("r2", SettleRequest{ActualCost: dec("4"), CostSet: true, ActualTokens: 1}); err != nil {
		return err
	}
	row, err := s.Get("r2")
	if err != nil {
		return err
	}
	if !row.SubCharged.Equal(dec("4")) || !row.WalletCharged.IsZero() {
		return fmt.Errorf("应扣在原套餐上")
	}
	v, err = s.View(fx.cust)
	if err != nil || !v.Wallet.IsZero() {
		return fmt.Errorf("未用套餐额度不能进钱包")
	}
	plan, err := s.CreatePlan("next", "10", 1000, 1000, 1000, 1000)
	if err != nil {
		return err
	}
	if _, err = s.BindPlan(fx.cust, plan); err != nil {
		return err
	}
	v, err = s.View(fx.cust)
	if err != nil || !v.SubAvailable.Equal(dec("10")) {
		return fmt.Errorf("新套餐不应继承旧扣费")
	}
	return nil
}

func caseF06(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "3", [4]int64{1000, 10, 1000, 1000}, "100", false)
	if err != nil {
		return err
	}
	v, err := s.View(fx.cust)
	if err != nil || v.Fallback {
		return fmt.Errorf("回退默认应关闭")
	}
	if _, err = admit(s, "a", fx.cust, fx.key, 0, "5", true); codeOf(err) != CodeBalance {
		return fmt.Errorf("关闭时应拒绝拆分，得到 %v", err)
	}
	if err = s.SetWalletFallback(fx.cust, true); err != nil {
		return err
	}
	row, err := admit(s, "b", fx.cust, fx.key, 0, "5", true)
	if err != nil {
		return err
	}
	if !row.SubReserved.Equal(dec("3")) || !row.WalletReserved.Equal(dec("2")) {
		return fmt.Errorf("应拆成套餐 3 + 钱包 2，得到 %s %s", row.SubReserved, row.WalletReserved)
	}
	if err = s.SetWalletFallback(fx.cust, false); err != nil {
		return err
	}
	row, err = s.Get("b")
	if err != nil || !row.WalletReserved.Equal(dec("2")) {
		return fmt.Errorf("关掉回退不能改已经预留的那一笔")
	}
	if _, err = admit(s, "c", fx.cust, fx.key, 0, "1", true); codeOf(err) != CodeBalance {
		return fmt.Errorf("之后的请求不能再拆到钱包，得到 %v", err)
	}
	if err = s.Settle("b", SettleRequest{ActualCost: dec("5"), CostSet: true}); err != nil {
		return err
	}
	v, err = s.View(fx.cust)
	if err != nil || !v.Wallet.Equal(dec("98")) || !v.SubAvailable.IsZero() {
		return fmt.Errorf("结算后钱包应为 98，套餐为 0，得到 %s %s", v.Wallet, v.SubAvailable)
	}
	return nil
}

func caseF07(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "1", [4]int64{1000, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Add(2)
	for i := 0; i < 2; i++ {
		go func(i int) {
			defer wg.Done()
			_, errs[i] = admit(s, fmt.Sprintf("c%d", i), fx.cust, fx.key, 1, "1", true)
		}(i)
	}
	wg.Wait()
	ok, balance := 0, 0
	for _, err := range errs {
		if err == nil {
			ok++
		} else if codeOf(err) == CodeBalance {
			balance++
		}
	}
	if ok != 1 || balance != 1 {
		return fmt.Errorf("应一成一败，得到 %v %v", errs[0], errs[1])
	}
	return nil
}

func caseF08(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "10", [4]int64{1000, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	if _, err = admit(s, "s", fx.cust, fx.key, 10, "10", true); err != nil {
		return err
	}
	if err = s.Settle("s", SettleRequest{ActualCost: dec("3"), CostSet: true, ActualTokens: 4}); err != nil {
		return err
	}
	v, err := s.View(fx.cust)
	if err != nil || !v.SubAvailable.Equal(dec("7")) || v.RollingTokens.Settled != 4 {
		return fmt.Errorf("应退回未用额度并按实际 token 计")
	}
	return nil
}

func caseF09(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "10", [4]int64{1000, 1, 1000, 1000}, "5", false)
	if err != nil {
		return err
	}
	_, err = s.Admit(AdmitRequest{
		RequestID: "job", CustomerID: fx.cust, KeyID: fx.key, Model: "m", Modality: "token",
		TokenUpper: 10, CostUpper: dec("4"), CostSet: true, CountAsPackage: true, Async: true,
	})
	if err != nil {
		return err
	}
	if err = s.Settle("job", SettleRequest{ActualCost: dec("0"), CostSet: true, ActualTokens: 0}); err != nil {
		return err
	}
	v, err := s.View(fx.cust)
	if err != nil || !v.SubAvailable.Equal(dec("10")) || !v.Wallet.Equal(dec("5")) || v.RollingRequests.Settled != 1 {
		return fmt.Errorf("免费失败应退钱留次数，得到套餐 %s 钱包 %s 次数 %d", v.SubAvailable, v.Wallet, v.RollingRequests.Settled)
	}
	if _, err = admit(s, "again", fx.cust, fx.key, 1, "1", true); codeOf(err) != CodeWindow {
		return fmt.Errorf("次数用完应拒绝，得到 %v", err)
	}
	_, err = s.Admit(AdmitRequest{
		RequestID: "poll", CustomerID: fx.cust, KeyID: fx.key, Model: "m", Modality: "token",
		CostSet: true, CountAsPackage: false,
	})
	if err != nil {
		return fmt.Errorf("轮询不应占用套餐次数: %v", err)
	}
	v, err = s.View(fx.cust)
	if err != nil || v.RollingRequests.Settled+v.RollingRequests.Reserved != 1 {
		return fmt.Errorf("轮询后套餐次数仍应为 1")
	}
	return nil
}

func caseF10(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "10", [4]int64{1000, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	row, err := admit(s, "old", fx.cust, fx.key, 1, "1", true)
	if err != nil {
		return err
	}
	if row.PriceVersion != 1 {
		return fmt.Errorf("版本=%d", row.PriceVersion)
	}
	if _, err = s.PublishPrice("m", "token", "0.02", "token"); err != nil {
		return err
	}
	if err = s.OpenPrice("m", "token"); err != nil {
		return err
	}
	row, err = s.Get("old")
	if err != nil || row.PriceVersion != 1 || !row.UnitPrice.Equal(dec("0.01")) {
		return fmt.Errorf("旧请求的价格被改写")
	}
	row, err = admit(s, "new", fx.cust, fx.key, 1, "1", true)
	if err != nil || row.PriceVersion != 2 {
		return fmt.Errorf("新请求应使用版本 2，得到 %v %d", err, row.PriceVersion)
	}
	return nil
}

func caseF11(s *Store) error {
	s.SetNow(time.Unix(1_700_000_000, 0))
	cust, err := s.CreateCustomer("c", 10, 10)
	if err != nil {
		return err
	}
	if err = s.WalletPost(cust, decimal.RequireFromString("1.2345678901235"), "round", "admin"); err != nil {
		return err
	}
	entries, err := s.WalletEntries(cust)
	if err != nil || len(entries) != 1 || !entries[0].Equal(decimal.RequireFromString("1.234567890124")) {
		return fmt.Errorf("12 位四舍五入失败: %v", entries)
	}
	tiny := decimal.RequireFromString("0.000000000001")
	if err = s.WalletPost(cust, tiny, "tiny", "admin"); err != nil {
		return err
	}
	if err = s.WalletPost(cust, tiny, "tiny2", "admin"); err != nil {
		return err
	}
	entries, err = s.WalletEntries(cust)
	if err != nil || len(entries) != 3 || !entries[0].Equal(decimal.RequireFromString("1.234567890124")) {
		return fmt.Errorf("流水不能被改写")
	}
	sum := decimal.Zero
	for _, e := range entries {
		sum = sum.Add(e)
	}
	v, err := s.View(cust)
	if err != nil || !v.Wallet.Equal(sum) || !v.Wallet.Equal(decimal.RequireFromString("1.234567890126")) {
		return fmt.Errorf("余额 %s 流水 %s", v.Wallet, sum)
	}
	return nil
}

func caseF12(s *Store) error {
	cust, err := s.CreateCustomer("c", 10, 10)
	if err != nil {
		return err
	}
	plain, id, err := s.IssueKey(cust)
	if err != nil {
		return err
	}
	if plain == HashKey(plain) || len(HashKey(plain)) != 64 {
		return fmt.Errorf("摘要长度不对")
	}
	got, _, err := s.LookupKey(plain)
	if err != nil || got != cust {
		return fmt.Errorf("明文应能查到客户")
	}
	if _, _, err = s.LookupKey(HashKey(plain)); err == nil {
		return fmt.Errorf("摘要本身不能当 Key 用")
	}
	if _, err = s.Reveal(id); codeOf(err) != CodeKey {
		return fmt.Errorf("Reveal 必须失败，得到 %v", err)
	}
	return nil
}

func caseF13(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	s.SetNow(at)
	cust, err := s.CreateCustomer("c", 10, 10)
	if err != nil {
		return err
	}
	if _, err = s.PublishPrice("m", "token", "0.01", "token"); err != nil {
		return err
	}
	if err = s.WalletPost(cust, dec("10"), "seed", "admin"); err != nil {
		return err
	}
	_, err = admit(s, "a", cust, 0, 1, "1", true)
	if codeOf(err) != CodeModel {
		return fmt.Errorf("未开放应拒绝，得到 %v", err)
	}
	if err = s.OpenPrice("m", "token"); err != nil {
		return err
	}
	if _, err = admit(s, "a", cust, 0, 1, "1", true); err != nil {
		return err
	}
	return nil
}

func caseF14(s *Store) error {
	t0 := int64(1_700_000_000)
	fx, err := prep(s, time.Unix(t0, 0).UTC(), "100", [4]int64{10, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	if _, err = admit(s, "hold", fx.cust, fx.key, 10, "1", true); err != nil {
		return err
	}
	_, err = admit(s, "next", fx.cust, fx.key, 1, "1", true)
	if codeOf(err) != CodeWindow || retryOf(err) != 0 {
		return fmt.Errorf("未结算占满窗口时不应给恢复时间，得到 %v retry=%d", err, retryOf(err))
	}
	if err = s.Settle("hold", SettleRequest{ActualCost: dec("1"), CostSet: true, ActualTokens: 10}); err != nil {
		return err
	}
	_, err = admit(s, "later", fx.cust, fx.key, 1, "1", true)
	if codeOf(err) != CodeWindow || retryOf(err) != t0+18000 {
		return fmt.Errorf("只剩已结算时应给出恢复时间，得到 %v retry=%d", err, retryOf(err))
	}
	return nil
}

func caseF15(s *Store) error {
	t0 := int64(1_700_000_000)
	fx, err := prep(s, time.Unix(t0, 0).UTC(), "10", [4]int64{1000, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	if _, err = admit(s, "u", fx.cust, fx.key, 1, "4", true); err != nil {
		return err
	}
	if err = s.MarkPending("u"); err != nil {
		return err
	}
	if err = s.Release("u"); codeOf(err) != CodePending {
		return fmt.Errorf("挂起后不能自动退，得到 %v", err)
	}
	v, err := s.View(fx.cust)
	if err != nil || !v.SubAvailable.Equal(dec("6")) {
		return fmt.Errorf("预留应继续占着")
	}
	s.SetNow(time.Unix(t0+86400, 0))
	ids, err := s.PendingAlerts()
	if err != nil || len(ids) != 1 || ids[0] != "u" {
		return fmt.Errorf("满 24 小时应列出，得到 %v %v", ids, err)
	}
	v, err = s.View(fx.cust)
	if err != nil || !v.SubAvailable.Equal(dec("6")) {
		return fmt.Errorf("列出之后也不能自动退")
	}
	return nil
}

func caseF16(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "10", [4]int64{1000, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	if _, err = admit(s, "same", fx.cust, fx.key, 1, "4", true); err != nil {
		return err
	}
	if _, err = admit(s, "same", fx.cust, fx.key, 1, "4", true); err != nil {
		return err
	}
	v, err := s.View(fx.cust)
	if err != nil || !v.SubAvailable.Equal(dec("6")) {
		return fmt.Errorf("重复准入不能扣两次")
	}
	in := SettleRequest{ActualCost: dec("4"), CostSet: true, ActualTokens: 1}
	if err = s.Settle("same", in); err != nil {
		return err
	}
	if err = s.Settle("same", in); err != nil {
		return err
	}
	if err = s.Settle("same", SettleRequest{ActualCost: dec("1"), CostSet: true, ActualTokens: 1}); err == nil {
		return fmt.Errorf("不同金额不能当成同一次结算")
	}
	return nil
}

func caseF17(s *Store) error {
	s.SetNow(time.Unix(1_700_000_000, 0))
	cust, err := s.CreateCustomer("c", 0, 0)
	if err != nil {
		return err
	}
	_, err = admit(s, "a", cust, 0, 1, "1", true)
	if codeOf(err) != CodeNotReady {
		return fmt.Errorf("未配置应拒绝，得到 %v", err)
	}
	return nil
}

func caseF18(*Store) error {
	codes := []string{CodeWindow, CodeAccount, CodeUpstream, CodeBalance, CodeModel, CodePending}
	seen := map[string]bool{}
	for _, c := range codes {
		if c == "" || seen[c] {
			return fmt.Errorf("错误码重复或为空: %s", c)
		}
		seen[c] = true
	}
	return nil
}

func caseF19(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	s.SetNow(at)
	cust, err := s.CreateCustomer("c", 10, 10)
	if err != nil {
		return err
	}
	if _, err = s.PublishPrice("img", "request", "1", "request"); err != nil {
		return err
	}
	if err = s.OpenPrice("img", "request"); err != nil {
		return err
	}
	plan, err := s.CreatePlan("p", "10", 5, 100, 100, 100)
	if err != nil {
		return err
	}
	if _, err = s.BindPlan(cust, plan); err != nil {
		return err
	}
	_, err = s.Admit(AdmitRequest{
		RequestID: "img1", CustomerID: cust, Model: "img", Modality: "request",
		CostUpper: dec("1"), CostSet: true, CountAsPackage: true,
	})
	if err != nil {
		return err
	}
	if err = s.Settle("img1", SettleRequest{ActualCost: dec("1"), CostSet: true, ActualTokens: 7}); err != nil {
		return err
	}
	v, err := s.View(cust)
	if err != nil || v.RollingTokens.Settled != 7 {
		return fmt.Errorf("带回的 token 应计入窗口")
	}
	_, err = s.Admit(AdmitRequest{
		RequestID: "img2", CustomerID: cust, Model: "img", Modality: "request",
		TokenUpper: 1, CostUpper: dec("1"), CostSet: true, CountAsPackage: true,
	})
	if codeOf(err) != CodeWindow || metricOf(err) != "tokens" {
		return fmt.Errorf("超出后的下一笔应拒绝，得到 %v", err)
	}
	return nil
}

func caseF20(s *Store) error {
	at := time.Unix(1_700_000_000, 0).UTC()
	fx, err := prep(s, at, "10", [4]int64{1000, 1000, 1000, 1000}, "", false)
	if err != nil {
		return err
	}
	row, err := s.Admit(AdmitRequest{
		RequestID: "up", CustomerID: fx.cust, KeyID: fx.key, Model: "m", Modality: "token",
		TokenUpper: 10, CountAsPackage: true,
	})
	if err != nil {
		return err
	}
	if !row.CostUpper.Equal(dec("0.1")) || row.PriceVersion != 1 {
		return fmt.Errorf("应按 0.01 预留 0.1，得到 %s v%d", row.CostUpper, row.PriceVersion)
	}
	if _, err = s.PublishPrice("m", "token", "0.05", "token"); err != nil {
		return err
	}
	if err = s.OpenPrice("m", "token"); err != nil {
		return err
	}
	if err = s.Raise("up", 15); err != nil {
		return err
	}
	row, err = s.Get("up")
	if err != nil {
		return err
	}
	if row.TokenUpper != 15 || !row.UnitPrice.Equal(dec("0.01")) || !row.CostUpper.Equal(dec("0.15")) {
		return fmt.Errorf("加预留应沿用旧单价，得到 token=%d price=%s cost=%s", row.TokenUpper, row.UnitPrice, row.CostUpper)
	}
	return nil
}
