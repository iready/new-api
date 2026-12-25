package controller

import (
	"net/http"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/middleware"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func ImpersonateUser(c *gin.Context) {
	setAuthNoStore(c)
	identity, ok := middleware.GetSessionAuthIdentity(c)
	if !ok {
		common.ApiErrorMsg(c, "当前登录会话无效")
		return
	}
	if raw, err := c.Cookie(service.OriginRefreshCookieName); err == nil && raw != "" {
		common.ApiErrorMsg(c, "已在代操作中")
		return
	}
	rawRefresh, err := c.Cookie(service.RefreshCookieName)
	sid, sidOK := service.RefreshTokenSID(rawRefresh)
	if err != nil || !sidOK || sid != identity.SessionID {
		common.ApiErrorMsg(c, "当前登录会话无效")
		return
	}
	var req struct {
		UserId int `json:"user_id"`
	}
	if err := common.DecodeJson(c.Request.Body, &req); err != nil || req.UserId <= 0 {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	if req.UserId == identity.UserID {
		common.ApiErrorMsg(c, "不能切换到自己")
		return
	}
	target, err := model.GetSelfUserById(req.UserId)
	if err != nil || target.Status != common.UserStatusEnabled {
		common.ApiErrorMsg(c, "用户不可用")
		return
	}
	if c.GetInt("role") <= target.Role {
		common.ApiErrorMsg(c, "只能切换到权限更低的用户")
		return
	}
	bundle, err := service.CreateLoginSession(target.Id, "impersonate", c.ClientIP(), c.Request.UserAgent())
	if err != nil {
		writeAuthSessionError(c, err)
		return
	}
	service.WriteOriginRefreshCookie(c, rawRefresh)
	service.WriteRefreshCookie(c, bundle.RefreshToken)
	service.WriteImpersonateHint(c, target.Username)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"access_token":      bundle.AccessToken,
			"token_type":        bundle.TokenType,
			"access_expires_at": bundle.AccessExpiresAt,
			"session":           bundle.Session,
			"user":              buildSelfUserData(target),
		},
	})
}

func ExitImpersonation(c *gin.Context) {
	setAuthNoStore(c)
	origin, err := c.Cookie(service.OriginRefreshCookieName)
	if err != nil || origin == "" {
		common.ApiErrorMsg(c, "当前不是代操作")
		return
	}
	bundle, user, err := service.RefreshLoginSession(origin, "", c.ClientIP(), c.Request.UserAgent())
	if err != nil {
		common.ApiErrorMsg(c, "原登录已失效，请退出后重新登录")
		return
	}
	if current, cookieErr := c.Cookie(service.RefreshCookieName); cookieErr == nil && current != "" {
		_ = service.RevokeByRefreshToken(current, "", "impersonate_exit")
	}
	service.WriteRefreshCookie(c, bundle.RefreshToken)
	service.ClearOriginRefreshCookie(c)
	service.ClearImpersonateHint(c)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "",
		"data": gin.H{
			"access_token":      bundle.AccessToken,
			"token_type":        bundle.TokenType,
			"access_expires_at": bundle.AccessExpiresAt,
			"session":           bundle.Session,
			"user":              buildSelfUserData(user),
		},
	})
}
