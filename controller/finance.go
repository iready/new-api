package controller

import (
	"bytes"
	"encoding/csv"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
)

func financeUserID(c *gin.Context) int {
	id, _ := strconv.Atoi(c.Query("user_id"))
	if id < 0 {
		return 0
	}
	return id
}

func financeKeyword(c *gin.Context) string {
	return strings.TrimSpace(c.Query("keyword"))
}

func formatFinanceUser(name string, id int) string {
	if id <= 0 {
		return "-"
	}
	if name != "" {
		return name + " (#" + strconv.Itoa(id) + ")"
	}
	return "#" + strconv.Itoa(id)
}

func financeWindow(c *gin.Context, export bool) (offset, limit int) {
	if export {
		return 0, 5000
	}
	page, _ := strconv.Atoi(c.Query("page"))
	size, _ := strconv.Atoi(c.Query("page_size"))
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 100 {
		size = 20
	}
	return (page - 1) * size, size
}

func writeFinancePage(c *gin.Context, items any, total int64) {
	if items == nil {
		items = []any{}
	}
	c.JSON(http.StatusOK, gin.H{"success": true, "data": gin.H{"items": items, "total": total}})
}

func writeFinanceCSV(c *gin.Context, name string, header []string, rows [][]string) {
	var buf bytes.Buffer
	buf.WriteString("\uFEFF")
	w := csv.NewWriter(&buf)
	_ = w.Write(header)
	_ = w.WriteAll(rows)
	w.Flush()
	c.Header("Content-Disposition", "attachment; filename="+name)
	c.Data(http.StatusOK, "text/csv; charset=utf-8", buf.Bytes())
}

func financeText(value string, limit int) (string, bool) {
	value = strings.TrimSpace(value)
	if value == "" || utf8.RuneCountInString(value) > limit {
		return "", false
	}
	return value, true
}

func ListFinanceLedger(c *gin.Context) {
	offset, limit := financeWindow(c, false)
	rows, total, err := model.ListFinanceLedger(financeUserID(c), financeKeyword(c), offset, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	writeFinancePage(c, rows, total)
}

func ExportFinanceLedger(c *gin.Context) {
	rows, _, err := model.ListFinanceLedger(financeUserID(c), financeKeyword(c), 0, 5000)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	out := make([][]string, 0, len(rows))
	for _, row := range rows {
		out = append(out, []string{
			strconv.Itoa(row.Id), formatFinanceUser(row.Username, row.UserId), row.Kind, strconv.Itoa(row.Amount),
			row.Reason, formatFinanceUser(row.OperatorName, row.OperatorId), row.RequestId, strconv.FormatInt(row.CreatedAt, 10),
		})
	}
	writeFinanceCSV(c, "wallet-ledger.csv", []string{"编号", "用户", "类型", "金额", "原因", "操作人", "请求 ID", "时间"}, out)
}

func ListFinanceBills(c *gin.Context) {
	offset, limit := financeWindow(c, false)
	rows, total, err := model.ListConsumeBills(financeUserID(c), financeKeyword(c), offset, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	writeFinancePage(c, rows, total)
}

func ExportFinanceBills(c *gin.Context) {
	rows, _, err := model.ListConsumeBills(financeUserID(c), financeKeyword(c), 0, 5000)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	out := make([][]string, 0, len(rows))
	for _, row := range rows {
		out = append(out, []string{
			strconv.Itoa(row.Id), strconv.FormatInt(row.CreatedAt, 10), strconv.Itoa(row.UserId), row.Username,
			row.ModelName, strconv.Itoa(row.Quota), strconv.Itoa(row.PromptTokens), strconv.Itoa(row.CompletionTokens),
			row.RequestId, row.UpstreamRequestId,
		})
	}
	writeFinanceCSV(c, "call-bills.csv", []string{"编号", "时间", "用户", "用户名", "模型", "额度", "输入 Token", "输出 Token", "请求 ID", "上游请求 ID"}, out)
}

func ListFinancePending(c *gin.Context) {
	offset, limit := financeWindow(c, false)
	rows, total, err := model.ListFinancePending(financeUserID(c), financeKeyword(c), offset, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	writeFinancePage(c, rows, total)
}

func ExportFinancePending(c *gin.Context) {
	rows, _, err := model.ListFinancePending(financeUserID(c), financeKeyword(c), 0, 5000)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	out := make([][]string, 0, len(rows))
	for _, row := range rows {
		out = append(out, []string{
			strconv.Itoa(row.Id), row.RequestId, row.TaskId, formatFinanceUser(row.Username, row.UserId),
			strconv.FormatInt(row.NextCheckAt, 10), strconv.FormatInt(row.ManualAt, 10), row.Note, formatFinanceUser(row.OperatorName, row.OperatorId),
		})
	}
	writeFinanceCSV(c, "pending-checks.csv", []string{"编号", "请求 ID", "任务", "用户", "下次查询", "进入人工", "备注", "操作人"}, out)
}

func CreateFinancePending(c *gin.Context) {
	var req struct {
		UserId    int    `json:"user_id"`
		Username  string `json:"username"`
		RequestId string `json:"request_id"`
		TaskId    string `json:"task_id"`
		Note      string `json:"note"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	userID, err := model.ResolveFinanceUserID(req.UserId, req.Username)
	if err != nil || userID <= 0 {
		common.ApiErrorMsg(c, "请输入有效的用户 ID 或用户名")
		return
	}
	requestID, ok := financeText(req.RequestId, 64)
	if !ok {
		common.ApiErrorMsg(c, "请填写请求 ID（1-64 个字符）")
		return
	}
	note, noteOK := financeText(req.Note, 200)
	if !noteOK {
		common.ApiErrorMsg(c, "请填写待核查原因（1-200 个字符）")
		return
	}
	taskID := strings.TrimSpace(req.TaskId)
	if utf8.RuneCountInString(taskID) > 128 {
		common.ApiErrorMsg(c, "任务 ID 过长")
		return
	}
	now := common.GetTimestamp()
	row := model.FinancePending{
		RequestId: requestID, TaskId: taskID, UserId: userID,
		NextCheckAt: now + 300, ManualAt: now, Note: note,
		OperatorId: c.GetInt("id"), CreatedAt: now,
	}
	if err := model.DB.Create(&row).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, userID, "finance.pending", map[string]any{
		"request_id": requestID, "task_id": taskID, "reason": note, "target_user_id": userID,
	})
	c.JSON(http.StatusOK, gin.H{"success": true, "data": row})
}

func ListFinanceDiff(c *gin.Context) {
	offset, limit := financeWindow(c, false)
	rows, total, err := model.ListFinanceDiff(financeUserID(c), financeKeyword(c), offset, limit)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	writeFinancePage(c, rows, total)
}

func ExportFinanceDiff(c *gin.Context) {
	rows, _, err := model.ListFinanceDiff(financeUserID(c), financeKeyword(c), 0, 5000)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	out := make([][]string, 0, len(rows))
	for _, row := range rows {
		out = append(out, []string{
			strconv.Itoa(row.Id), row.RequestId, formatFinanceUser(row.Username, row.UserId), row.Expected, row.Actual, row.Reason, formatFinanceUser(row.OperatorName, row.OperatorId),
		})
	}
	writeFinanceCSV(c, "reconciliation-diffs.csv", []string{"编号", "请求 ID", "用户", "期望", "实际", "原因", "操作人"}, out)
}

func CreateFinanceDiff(c *gin.Context) {
	var req struct {
		UserId    int    `json:"user_id"`
		Username  string `json:"username"`
		RequestId string `json:"request_id"`
		Expected  string `json:"expected"`
		Actual    string `json:"actual"`
		Reason    string `json:"reason"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	userID, err := model.ResolveFinanceUserID(req.UserId, req.Username)
	if err != nil || userID <= 0 {
		common.ApiErrorMsg(c, "请输入有效的用户 ID 或用户名")
		return
	}
	requestID, ok := financeText(req.RequestId, 64)
	if !ok {
		common.ApiErrorMsg(c, "请填写请求 ID（1-64 个字符）")
		return
	}
	expected, expOK := financeText(req.Expected, 64)
	if !expOK {
		common.ApiErrorMsg(c, "请填写期望金额")
		return
	}
	actual, actOK := financeText(req.Actual, 64)
	if !actOK {
		common.ApiErrorMsg(c, "请填写实际金额")
		return
	}
	reason, reasonOK := financeText(req.Reason, 200)
	if !reasonOK {
		common.ApiErrorMsg(c, "请填写差异原因（1-200 个字符）")
		return
	}
	row := model.FinanceDiff{
		RequestId: requestID, UserId: userID, Expected: expected, Actual: actual,
		Reason: reason, OperatorId: c.GetInt("id"), CreatedAt: common.GetTimestamp(),
	}
	if err := model.DB.Create(&row).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, userID, "finance.diff", map[string]any{
		"request_id": requestID, "expected": expected, "actual": actual, "reason": reason, "target_user_id": userID,
	})
	c.JSON(http.StatusOK, gin.H{"success": true, "data": row})
}
