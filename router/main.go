package router

import (
	"fmt"
	"net/http"
	"os"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/middleware"

	"github.com/gin-gonic/gin"
)

// SetPluginLoginCallbackRouter serves the shared plugin-login callback. Trae
// only redirects to <origin>/authorize, so the path cannot carry a plugin
// segment; the flow records which plugin started it.
func SetPluginLoginCallbackRouter(router *gin.Engine) {
	// No auth middleware: the vendor sends the browser here cross-site, so no
	// dashboard cookie accompanies the request. The single-use state token in
	// the query identifies the flow.
	router.GET("/authorize", controller.CompletePluginLoginCallbackPage)
}

func SetRouter(router *gin.Engine, assets WebAssets) {
	// The vendor's browser redirect lands on a fixed root path, so it is
	// registered before the SPA fallback would answer it with index.html.
	SetPluginLoginCallbackRouter(router)
	SetApiRouter(router)
	SetDashboardRouter(router)
	SetRelayRouter(router)
	SetTaskPluginProtocolRouter(router)
	SetVideoRouter(router)
	SetTaskRouter(router)
	pluginDispatcher := SetPluginRouter(router)
	frontendBaseUrl := os.Getenv("FRONTEND_BASE_URL")
	if common.IsMasterNode && frontendBaseUrl != "" {
		frontendBaseUrl = ""
		common.SysLog(common.LogText("FRONTEND_BASE_URL is ignored on master node"))
	}
	if frontendBaseUrl == "" {
		SetWebRouter(router, assets, pluginDispatcher)
	} else {
		frontendBaseUrl = strings.TrimSuffix(frontendBaseUrl, "/")
		router.NoRoute(
			pluginDispatcher,
			middleware.RouteTag("web"),
			middleware.AccessTokenAudit(),
			func(c *gin.Context) {
				c.Redirect(http.StatusMovedPermanently, fmt.Sprintf("%s%s", frontendBaseUrl, c.Request.RequestURI))
			},
		)
	}
}
