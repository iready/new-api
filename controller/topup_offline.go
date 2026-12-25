package controller

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
	"github.com/shopspring/decimal"
)

const (
	offlineReceiptDir = "data/offline-receipts"
	maxOfflineReceipt = 2 << 20
)

func RequestOfflineTopUp(c *gin.Context) {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "支付功能未开放"})
		return
	}
	pay, err := decimal.NewFromString(strings.TrimSpace(c.PostForm("amount")))
	pay = operation_setting.RoundYuan(pay)
	if err != nil || !pay.IsPositive() || pay.GreaterThan(decimal.NewFromInt(10000000)) {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "请填写付款金额"})
		return
	}
	transNo := strings.TrimSpace(c.PostForm("trans_no"))
	remark := strings.TrimSpace(c.PostForm("remark"))
	if transNo == "" || utf8.RuneCountInString(transNo) > 64 {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "请填写对方转账流水号"})
		return
	}
	if utf8.RuneCountInString(remark) > 200 {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "备注过长"})
		return
	}
	userId, convErr := strconv.Atoi(strings.TrimSpace(c.PostForm("user_id")))
	if convErr != nil || userId <= 0 {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "请选择用户"})
		return
	}
	user, err := model.GetUserById(userId, false)
	if err != nil || user == nil {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "用户不存在"})
		return
	}
	if user.Status != common.UserStatusEnabled {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "用户不可用"})
		return
	}
	group, err := model.GetUserGroup(userId, true)
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "获取用户分组失败"})
		return
	}
	credited, err := model.QuotaFromYuan(yuanFace(pay))
	if err != nil {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": err.Error()})
		return
	}
	if err = model.ValidateTopUpQuotaCapacity(userId, credited); err != nil {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": err.Error()})
		return
	}
	used, err := model.OfflineTransNoUsed(transNo)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if used {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "该流水号已提交过"})
		return
	}
	var receipt []byte
	var receiptExt string
	file, fileErr := c.FormFile("receipt")
	if fileErr == nil && file != nil && file.Size > 0 {
		if file.Size > maxOfflineReceipt {
			c.JSON(http.StatusOK, gin.H{"message": "error", "data": "请上传 2MB 以内的凭证图片"})
			return
		}
		src, err := file.Open()
		if err != nil {
			c.JSON(http.StatusOK, gin.H{"message": "error", "data": "读取凭证失败"})
			return
		}
		defer src.Close()
		buf, err := io.ReadAll(io.LimitReader(src, maxOfflineReceipt+1))
		if err != nil || len(buf) == 0 || len(buf) > maxOfflineReceipt {
			c.JSON(http.StatusOK, gin.H{"message": "error", "data": "请上传 2MB 以内的凭证图片"})
			return
		}
		receiptExt = offlineReceiptExt(http.DetectContentType(buf))
		if receiptExt == "" {
			c.JSON(http.StatusOK, gin.H{"message": "error", "data": "凭证只支持 jpg、png、webp"})
			return
		}
		receipt = buf
	}

	tradeNo := fmt.Sprintf("USR%dNO%s%d", userId, common.GetRandomString(6), time.Now().Unix())
	filename := ""
	if len(receipt) > 0 {
		filename = tradeNo + receiptExt
	}
	topUp := &model.TopUp{
		UserId:          userId,
		Amount:          yuanFace(pay),
		Money:           payYuan(pay, group),
		TradeNo:         tradeNo,
		PaymentMethod:   model.PaymentMethodOffline,
		PaymentProvider: model.PaymentProviderOffline,
		CreateTime:      time.Now().Unix(),
		Status:          common.TopUpStatusPending,
		ReceiptImage:    filename,
		TransNo:         transNo,
		Remark:          remark,
	}
	if err = topUp.Insert(); err != nil {
		c.JSON(http.StatusOK, gin.H{"message": "error", "data": "创建订单失败"})
		return
	}
	if filename != "" {
		if err = os.MkdirAll(offlineReceiptDir, 0o755); err != nil {
			_ = model.DeleteTopUpByTradeNo(tradeNo)
			c.JSON(http.StatusOK, gin.H{"message": "error", "data": "保存凭证失败"})
			return
		}
		if err = os.WriteFile(filepath.Join(offlineReceiptDir, filename), receipt, 0o644); err != nil {
			_ = model.DeleteTopUpByTradeNo(tradeNo)
			c.JSON(http.StatusOK, gin.H{"message": "error", "data": "保存凭证失败"})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{"message": "success", "data": tradeNo})
}

func GetOfflineReceipt(c *gin.Context) {
	tradeNo := strings.TrimSpace(c.Query("trade_no"))
	topUp := model.GetTopUpByTradeNo(tradeNo)
	if topUp == nil || topUp.PaymentMethod != model.PaymentMethodOffline || topUp.ReceiptImage == "" {
		c.Status(http.StatusNotFound)
		return
	}
	if c.GetInt("role") < common.RoleAdminUser && topUp.UserId != c.GetInt("id") {
		c.Status(http.StatusForbidden)
		return
	}
	name := filepath.Base(topUp.ReceiptImage)
	if name != topUp.ReceiptImage {
		c.Status(http.StatusNotFound)
		return
	}
	c.File(filepath.Join(offlineReceiptDir, name))
}

func AuditOfflineTopUp(c *gin.Context) {
	var req struct {
		TradeNo string `json:"trade_no"`
		Pass    bool   `json:"pass"`
		Explain string `json:"explain"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.TradeNo) == "" {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	explain := strings.TrimSpace(req.Explain)
	if utf8.RuneCountInString(explain) > 200 {
		common.ApiErrorMsg(c, "审核说明过长")
		return
	}
	if !req.Pass && explain == "" {
		common.ApiErrorT(c, "A reason is required")
		return
	}
	topUp := model.GetTopUpByTradeNo(req.TradeNo)
	if topUp == nil || topUp.PaymentMethod != model.PaymentMethodOffline {
		common.ApiErrorMsg(c, "不是线下收款订单")
		return
	}
	operatorId := c.GetInt("id")
	LockOrder(req.TradeNo)
	defer UnlockOrder(req.TradeNo)
	if req.Pass {
		if err := model.ManualCompleteTopUp(req.TradeNo, c.ClientIP()); err != nil {
			common.ApiError(c, err)
			return
		}
		if err := model.SetTopUpAudit(req.TradeNo, explain, operatorId); err != nil {
			common.ApiError(c, err)
			return
		}
		recordManageAuditFor(c, topUp.UserId, "topup.offline_audit", map[string]any{
			"trade_no": req.TradeNo, "pass": true, "reason": explain, "target_user_id": topUp.UserId,
		})
		common.ApiSuccess(c, nil)
		return
	}
	if err := model.RejectOfflineTopUp(req.TradeNo, explain, operatorId); err != nil {
		common.ApiError(c, err)
		return
	}
	recordManageAuditFor(c, topUp.UserId, "topup.offline_audit", map[string]any{
		"trade_no": req.TradeNo, "pass": false, "reason": explain, "target_user_id": topUp.UserId,
	})
	common.ApiSuccess(c, nil)
}

func offlineReceiptExt(contentType string) string {
	switch contentType {
	case "image/jpeg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	default:
		return ""
	}
}
