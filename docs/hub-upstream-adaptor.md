# WorkBuddy / Trae 上游核心协议（国内版）

这份文档交给下一个 AI 实现。协议细节在后面各节，实现时按那些字段发，不要再改协议。

## 先读这几条

**改好之前不要重启 new-api，也不要拿正在跑的 new-api 做测试。** 本机 new-api 是 qc 服务 `new-api`，地址 `http://127.0.0.1:3001`。实现过程中不要 `svc restart new-api`，不要对 3001 发登录或对话请求，不要为了看页面去重新构建 `web/dist`。代码写完就停，交给用户决定什么时候重启。

不要 `go build`。本机 Go 1.25.5 且 `GOTOOLCHAIN=local`，模块要求 1.26.10，`go test` / `go run` 会直接失败。不要为了验证去改 Go 工具链。不要 commit，不要 push。

不要打印或写入 token、refresh token、`services.yml` 里的密钥、数据库 DSN。不要读取或修改 `D:/zyq/workbuddy2api-data/accounts` 里的凭据文件。不要改 workbuddy2api-hub 和 model-hub 的代码，它们只作对照。

new-api 仓库里已有与本任务无关的未提交改动。只加下面列出的文件和改动，不要回滚、不要顺手改别的。

仓库：`D:\zyq\kj_all_in\new-api`。

已定的范围：

- 国内版。客户端只走 OpenAI `/v1/chat/completions`（含 tools）。一条渠道多个号，用 new-api 现成的多 Key 轮询，不做权重。
- 做成 provider 插件，不写新的 Go 渠道类型。登录、多账号、刷新、停用沿用插件渠道（渠道类型 61）。
- WorkBuddy 第一版只做现网那种桌面版身份 `product=workbuddy`：不发 `X-Device-Token`，请求体不 gzip。`X-Domain` 用登录返回的 `domain`。
- 导入是插件登录框里粘贴凭据 JSON，或走 OAuth。不要把裸 token 填进渠道 Key 输入框。
- 代理用渠道自己的代理，一个渠道里的号共用。
- 第一版不拉上游模型列表。模型名由管理员在渠道里手填，必须是上游认识的名字。不要把 `accounts/model.json` 抄进插件。

## 要新增和要改的文件

| 文件 | 做什么 |
|---|---|
| `plugins/tasks/workbuddy/plugin.js` | 新建。WorkBuddy 的 `login` / `refresh` / `convertRequest` / `convertResponse` / `convertStreamEvent` |
| `plugins/tasks/trae/plugin.js` | 新建。Trae 的同样五个钩子，外加工具调用的文本协议 |
| `plugins/embed.go` | 不用改。它嵌入 `plugins/tasks/*/plugin.js`，新目录会被自动注册 |
| `pkg/jsplugin/utils.go` | 加 `utils.generateP256()`，给 Trae 登录生成设备密钥 |
| `docs/plugin-api/v1.d.ts` | 补上 `generateP256` 的声明，跟 `utils.go` 一致 |
| `service/provider_plugin_login.go` | `CompletePluginLoginCallback` 在 `state` 为空时改认 `loginTraceID` |
| `model/channel.go` | 多 Key 增加冷却截止时间；`GetNextEnabledKey` 跳过未到期的号 |

插件不能导出 `buildSubmitRequest`，也不能写 `routes`、`protocols`、`fetchMode`、`auth`、`channelTypes`。有 `meta.relay` 就是 provider 插件。加载规则在 `pkg/jsplugin/registry.go` 的 `buildSubmitRequest` 判断附近，以及 `docs/plugin-api/v1.md` 的 “Provider part” 和 “Relay routes”。

钩子签名以 `docs/plugin-api/v1.d.ts` 为准。`login` 的步骤、`CredentialResult`、`convertRequest` 的 `UpstreamRequest`、`convertStreamEvent` 的 `StreamResult` 都在这个文件里。

## 插件怎么接进请求

两个插件的 `meta.relay` 都是一条：

```js
relay: [{
  incoming_path: "/v1/chat/completions",
  upstream_path: "/v2/chat/completions",   // Trae 写成 /api/ide/v1/llm_raw_chat
  converter: "plugin",
}]
```

`converter: "plugin"` 要求三个转换钩子都导出。宿主把客户端的 OpenAI 请求交给 `convertRequest`，把上游 SSE 逐帧交给 `convertStreamEvent`，再把插件返回的内容当作 OpenAI 响应去计费。见 `docs/plugin-api/v1.md` “Converters”，以及 `relay/channel/providerplugin/stream.go` 的 `lineSource.next`：SSE 的 `event:` 进 `input.event`，`data:` 的值进 `input.data`（没有 `data: ` 前缀）。`data: [DONE]` 时 `input.data` 是 `[DONE]`。流结束再调用一次 `{done: true}`。

客户端要流式时，`convertStreamEvent` 只能返回 `events`。宿主把每条写成 `data: ...\n\n`（`stream.go` 的 `queue`）。客户端不要流式时，中途不能返回 `events`，在 `{done: true}` 时返回完整的 `chat.completion` JSON `body`。

`convertRequest` 返回的 `headers` 不能设置 `Content-Type`、`Authorization`、`Content-Encoding`，也不能覆盖凭据里已有的头。`Content-Type` 用返回值的 `contentType`。`Authorization` 放在登录和刷新返回的 `headers` 里，宿主每个请求都会带上（`relay/channel/providerplugin/adaptor.go` 的 `SetupRequestHeader`）。每次请求都变的头（会话 ID、trace）放在 `convertRequest` 的 `headers` 里。

`utils.fetch` 只能访问渠道 Base URL 的主机和 `meta.allowedHosts`。登录、刷新都用 `utils.fetch`。

凭据存在渠道 Key 里，一行一个，格式是宿主的包装，不是裸 JSON。插件只返回 `CredentialResult`：`credential`（给钩子看的数据）、`headers`（每个请求都带的头）、`expiresAt`（unix 秒）、`accountId`、`label`。包装和 64 KiB 上限在 `pkg/jsplugin/provider.go` 的 `Credential`。同一 `accountId` 重复登录会覆盖旧行，见 `service/provider_plugin_login.go` 的 `StorePluginLoginCredential`。

`refresh` 由宿主在过期前和上游 401 时调用，按渠道加锁。返回新的 `CredentialResult` 会写回这一行。返回 `{relogin: true}` 会停用这个号。实现在 `service/provider_plugin.go` 的 `RefreshPluginCredential`。刷新必须把新的 refresh token 放进 `credential`，旧的上游会立刻作废。

## WorkBuddy 插件

`meta.key` 用 `workbuddy`。`baseUrl` 用 `https://copilot.tencent.com`。`allowedHosts` 包含 `copilot.tencent.com`、`www.codebuddy.cn`。

### 登录

`ctx.login.state` 用不上，登录 state 由上游签发。

1. `login(ctx, null)` 返回 `fields`：一个可选的 textarea，名字 `credential`，提示粘贴凭据 JSON；留空就走 OAuth。
2. `login(ctx, {fields})`：textarea 有内容就解析成凭据并返回 `done`。留空则 `POST https://copilot.tencent.com/v2/plugin/auth/state?platform=CLI`，body `{}`，返回 `device` 步骤。`verificationUri` 是 `data.authUrl`，`userCode` 和 `session.state` 都是 `data.state`，`interval` 3，`expiresIn` 600。
3. `login(ctx, {poll: true})`：`GET /v2/plugin/auth/token?state=<session.state>`。`code == 11217` 返回 `pending`。`code == 0` 且有 `accessToken` 返回 `done`。其它 code 抛错，消息用上游的 `msg`。

登录和轮询的请求头见下面「登录」一节。`uid` 从 accessToken 的 JWT payload 取，不校验签名。`expiresAt` 用返回值，没有就用 JWT 的 `exp`，单位是秒。

`done` 时：

- `accountId` = uid，`label` = nickname 或 uid 前 8 位。
- `credential` = `{uid, accessToken, refreshToken, expiresAt, domain, nickname, product: "workbuddy"}`。`domain` 用返回的 `data.domain`，现网三个号都是 `www.codebuddy.cn`，缺了才用 `copilot.tencent.com`。
- `headers` 放桌面版里每次不变的头：`Authorization: Bearer <accessToken>`，以及下面「桌面版身份请求头」里除会话 ID 和 trace 以外的头。`X-Domain` 用 credential 里的 `domain`。不放 `X-Device-Token`。
- `expiresAt` 用上面算出的秒。

粘贴的 JSON 接受同样的字段名（`accessToken` / `refreshToken` / `uid` / `domain`）。缺 token 或 uid 就拒绝。

### 刷新

对照 `wb_accounts.py` 的 `_refresh_locked`。`POST https://copilot.tencent.com/v2/plugin/auth/token/refresh`，body `{}`，头见下面「刷新」一节，`X-Domain` 用凭据里的 `domain`。成功后 `headers.Authorization` 和 `credential.accessToken`、`refreshToken`、`expiresAt` 一起更新。HTTP 401 或响应里没有 accessToken 时返回 `{relogin: true}`。

### 对话

`convertRequest`：

- `url` 固定 `https://copilot.tencent.com/v2/chat/completions`。`stream: true`（上游只返回 SSE）。`contentType: "application/json"`。
- 请求体按下面「请求体加工」做。不要移植 `apply_prompt_mode`，不要注入 hub 的 `SYSTEM_PROMPT`，不要做指纹清洗。那些是 workbuddy2api-hub 自己的入口行为，new-api 收到的就是客户端请求。
- 要移植的是上游会拒绝的格式：`normalize_roles`、`merge_adjacent_tool_calls`、`repack_tool_result_blocks`、`cleanup_orphan_tool_calls`、`translate_max_completion_tokens`、`normalize_tool_choice`、`normalize_tools`、`normalize_stop`、DeepSeek 的 thinking / `reasoning_effort` 补全、`gpt-` 的 `max_tokens` 下限 16、`ensure_explicit_effort`、删掉 `_` 开头的字段、强制 `stream: true` 和 `stream_options.include_usage`。函数都在 `wb_proxy.py` 的 `build_upstream_body` 及其调用的同名函数里。
- 每次请求新生成的头放在返回的 `headers`：`X-Conversation-ID`、`X-Conversation-Request-ID`、`X-Root-Request-ID`（与 Request-ID 相同）、`X-Conversation-Message-ID`、`X-Request-ID`、`X-Trace-ID`、`traceparent`、`b3`、`X-B3-TraceId`、`X-B3-SpanId`、`X-B3-Sampled`。形态见下面「会话 ID 头」的桌面版。用 `utils.uuid()`。不要做成按会话固定，现网桌面版是每次请求新的。

`convertStreamEvent`：上游帧已经是 OpenAI chunk。`input.data` 是 `[DONE]` 时丢弃。其它帧原样放进 `events`（流式客户端）。非流式则自己拼 content、tool_calls、usage，在 `{done: true}` 返回一个 `chat.completion`。`usage` 必须留在返回里，宿主靠它计费。

## Trae 插件

`meta.key` 用 `trae`。`baseUrl` 用 `https://trae-api-cn.mchost.guru`（对话主机）。`allowedHosts` 包含 `www.trae.cn`、`api.trae.cn`、`api.trae.com.cn`、`trae-api-cn.mchost.guru`。

`api.trae.com.cn` 只承接换 token 和 GetUserInfo。`/api/ide/v1/*` 打到它上面是 404，对话必须打 `trae-api-cn.mchost.guru`。

### 宿主要补的两处

1. `utils.generateP256()`，放在 `pkg/jsplugin/utils.go`，紧挨 `signRS256`。无参数。用 `crypto/ecdsa` 生成 P-256，返回 `{privateKeyPEM, publicKeyPEM}`，分别是 SEC1 `EC PRIVATE KEY` 和 SPKI `PUBLIC KEY` 的 PEM。错误信息不要带密钥内容。国内版刷新不签名，所以不要做 `signES256`。声明补进 `docs/plugin-api/v1.d.ts` 的 utils 区。
2. `service/provider_plugin_login.go` 的 `CompletePluginLoginCallback`：`params["state"]` 为空时用 `params["loginTraceID"]`，还为空再用 `params["login_trace_id"]`，并写回 `params["state"]`。后面的 `callbackInput` 会拿 `state` 和流程 token 对比。插件必须把 `ctx.login.state` 原样放进授权页的 `login_trace_id`，不要自己另造一个。

回调地址用 `ctx.login.redirectUri`（`PluginLoginRedirectURI`，即服务器地址 + `/oauth/plugin/trae/callback`）。Python 只接受 `http://127.0.0.1` 或 https。服务器地址是否已经是 `http://127.0.0.1:3001` 由用户的系统设置决定，代码里不要改它。Trae 授权页是否接受这个回调地址没有实测过；不接受时登录框改走 `paste` 步骤，让用户把浏览器地址栏粘回来。这一步等用户重启之后再试，实现时不要自己去点登录。

### 登录

第一步同样是可选的粘贴框。有 JSON 就解析，字段见文末「凭据 JSON」。没有则：

1. `utils.generateP256()` 得到设备密钥。`machine_id` 32 位 hex，`device_id` 16 位数字且首位非 0。私钥放进 `session`，不要放进返回给浏览器的 url。
2. 返回 `redirect`，`url` 是 `https://www.trae.cn/authorization` 加上文中的参数表。`login_trace_id` = `ctx.login.state`。`auth_callback_url` = `ctx.login.redirectUri`。`code_challenge` 用 `ctx.login.codeChallenge`，方法 S256。
3. `login(ctx, {callback})` 读 `authCodeInfo`（JSON 字符串，取 `AuthCode`）、`host`、`userInfo`（只取昵称）。`host` 只允许 `https://api.trae.cn` 和 `https://api.trae.com.cn`，缺省 `https://api.trae.cn`。然后 `POST <host>/trae/api/v3/oauth/ExchangeToken`，body 见「用授权码换 token」。没有 UserID 再 `POST https://api.trae.com.cn/cloudide/api/v3/trae/GetUserInfo`。企业号拒绝。
4. `credential` 保存 `uid`、`token`、`refresh_token`、`expired_at`、`refresh_expired_at`、`host`、`device_id`、`machine_id`、`privateKeyPEM`。`headers` 放下面「对话」里那些每次不变的头，`Authorization` 是 `Cloud-IDE-JWT <token>`，`x-ide-token` 是同一个 token。`accountId` = uid。

### 刷新

对照 `trae_client.py` 的 `_refresh_account_request` 里 realm 为 cn 的分支。`POST https://api.trae.com.cn/cloudide/api/v3/trae/oauth/ExchangeToken`，body 只有 `ClientID`、`RefreshToken`、`ClientSecret: "-"`、`UserID`。不带 `DeviceProof`。响应在 `Result` 里。新的 `RefreshToken` 必须写回。没有 Token 或 HTTP 401 返回 `{relogin: true}`。

### 对话和工具

`convertRequest` 的 `url` 是 `https://trae-api-cn.mchost.guru/api/ide/v1/llm_raw_chat`，`stream: true`。请求体按「请求体」一节：`model_name`、parts 数组、`parameters`。`X-Request-Id` 每次用 `utils.uuid()`，放在 `convertRequest` 的 headers。`X-Device-Id` 和 `X-Machine-Id` 用凭据里登录时生成的值，放在凭据 headers，不要按 uid 再派生一套。

工具调用没有结构化协议，按「工具调用」一节做：

- 发出：`tools_system_prompt` 的模板（`TRAE_TOOL_BEGIN` / `TRAE_TOOL_END`）拼进 system。历史 assistant 的 `tool_calls` 用 `LEAK_MARKER` 写进 content。历史 `role: tool` 改成 user，前缀 `TOOL_RESULT_MARKER`。这些常量在 `trae_proxy.py` 6910 行和 4726 行附近。`flatten_messages` 只移植 `structured=False` 那条路径。
- 收回：`convertStreamEvent` 用 `state` 保存未完成的 `<|FunctionCallBegin|>` 缓冲。行为对照 `convert_tool_markers` 和 `iter_inner_sse` 里的 `ToolMarkerStream`：标记跨帧、非法 JSON 原样当正文、合法则变成 OpenAI `tool_calls` delta，并发过工具调用时 `finish_reason` 为 `tool_calls`。模型复述 `[assistant 请求调用工具]` 的还原对照 `parse_leaked_tool_calls`。不要把 `trae_proxy.py` 整文件搬进来。

SSE 帧的 `event` 值和处理见「响应 SSE 帧」表。`progress_notice` 的 data 是 JSON 字符串，不要当对象。`error` 帧按「错误码」表返回 `{error: {status, message}}`。`token_usage` 转成 OpenAI `usage` 放进 chunk，对照 `trae_usage_to_openai`。

## 429 冷却

new-api 默认只在 401 时自动停用渠道（`setting/operation_setting/status_code_ranges.go` 的 `AutomaticDisableStatusCodeRanges`）。429 在重试范围内，请求会换渠道再试，但同一个号马上又能被选中。

在 `model/channel.go` 的 `ChannelInfo` 加 `MultiKeyCooldownUntil map[int]int64`（unix 秒，`json:"multi_key_cooldown_until,omitempty"`）。`GetNextEnabledKey`（约 219 行）跳过截止时间未到的下标。全部号都在冷却中就返回 429，不要挑一个冷却中的号。

写这个截止时间的函数跟 `handlerMultiKeyUpdate` 一样按正在用的 key 字符串找下标，但不要把号标成停用，也不要改渠道状态。只在渠道类型是 61、且插件 key 是 `workbuddy` 或 `trae`、且本次上游状态是 429 时调用。时长用响应的 `Retry-After` 秒数，没有就用 60 秒。其它渠道类型不要走进这段逻辑。

## 对照用的源码位置

WorkBuddy，仓库 `D:\zyq\workbuddy2api-hub`：

| 行为 | 位置 |
|---|---|
| 登录申请、轮询 | `wb_accounts.py` `start_login` / `poll_login`，约 5228、5264 行 |
| 刷新 | `wb_accounts.py` `_refresh_locked`，约 2139 行 |
| 路径和国内版域名 | `wb_accounts.py` `REALM_CONFIGS`、`AUTH_STATE_PATH` 起，约 351、384 行 |
| 桌面版请求头 | `wb_identity.py` `build_identity_headers` 的 `PRODUCT_DESKTOP` 分支，约 458、504 行；`endpoint_for` 约 312 行 |
| 对话请求体 | `wb_proxy.py` `build_upstream_body`，约 14538 行 |
| 现网三个号 | `D:/zyq/workbuddy2api-data/accounts`。只看字段名，不要打开 token |

Trae，仓库 `D:\zyq\model-hub\hub\engines\trae`：

| 行为 | 位置 |
|---|---|
| 授权页参数、换 token、设备密钥 | `trae_oauth.py` `OAuthManager.start`、`_exchange_context`，约 548、1009 行；常量约 52 行 |
| 国内版主机、刷新、对话头 | `trae_client.py` `REALMS["cn"]`、`auth_headers`、`_refresh_account_request`，约 79、642、1188 行 |
| 路径常量 | `trae_client.py` `PATH_CHAT`、`PATH_EXCHANGE_TOKEN`，约 124 行 |
| 请求体 | `trae_proxy.py` `build_trae_body`，约 7214 行 |
| 工具文本协议和 SSE | `trae_proxy.py` `tools_system_prompt`、`iter_inner_sse`、`trae_usage_to_openai`、`trae_error_status`，约 6944、8271、6878、6835 行 |

new-api：

| 行为 | 位置 |
|---|---|
| 插件钩子类型 | `docs/plugin-api/v1.d.ts` |
| 插件渠道行为说明 | `docs/plugin-api/v1.md` “Provider part”“Relay routes”“Converters”“Request hooks” |
| 回调认 state | `service/provider_plugin_login.go` `CompletePluginLoginCallback` |
| 凭据写回、刷新锁 | `service/provider_plugin.go` `RefreshPluginCredential`；`pkg/jsplugin/provider.go` `Credential` |
| SSE 怎么交给插件、插件输出怎么写回 | `relay/channel/providerplugin/stream.go` |
| JS 工具函数 | `pkg/jsplugin/utils.go` |
| 多 Key 挑选 | `model/channel.go` `GetNextEnabledKey` |

## 不要做的

面板、用量 JSONL、定价、签到、生图生视频、国际版、CLI / VSCode 身份、gzip 请求体、按会话固定 WorkBuddy 的会话 ID、按权重挑号、自动同步模型列表、从桌面客户端读凭据文件。

---

范围：只写怎么拿令牌、怎么刷新、怎么发对话请求、怎么解析返回。只做国内版；new-api 只在本机运行；客户端只走 OpenAI `/v1/chat/completions`（含 tools）；一条渠道多个号；Trae 第一版就要支持工具调用；导入只支持粘贴凭据 JSON；代理按渠道配置。

## 现网 WorkBuddy（wb-proxy）

`~/.runner/services.yml` 里 `wb-proxy` 的账号目录是 `D:/zyq/workbuddy2api-data/accounts`，`WB_PROXY_DEFAULT_REALM=cn`。三个号都是 OAuth 登录的个人号，没有单独代理：

| 昵称 | 出站身份 product | 登录 platform | domain | weight |
|---|---|---|---|---|
| 伍嘉仪 | workbuddy（桌面版） | CLI | www.codebuddy.cn | 5 |
| 晓岁丰宁 | workbuddy（桌面版） | CLI | www.codebuddy.cn | 3 |
| zouyq | workbuddy（桌面版） | CLI | www.codebuddy.cn | 1 |

`platform` 只是登录接口的 `?platform=CLI`。真正发出去的身份是凭证里的 `product`，三个号都是 `workbuddy`。账号目录和 `settings.json` 里都没有设备 token，现网就是不带 `X-Device-Token` 在跑。第一版按这个做：桌面版身份，不发设备 token。`X-Domain` 用登录返回的 `domain`（这三个号是 `www.codebuddy.cn`），不要写死 `copilot.tencent.com`。weight 是平滑加权轮询；new-api 多 Key 没有权重，第一版用现成的轮询。

源码依据：WorkBuddy 取 `D:\zyq\workbuddy2api-hub`（`wb_accounts.py`、`wb_identity.py`、`wb_proxy.py`），Trae 取 `D:\zyq\model-hub\hub\engines\trae`（`trae_oauth.py`、`trae_client.py`、`trae_proxy.py`）。

---

## WorkBuddy

### 登录：轮询式，不需要回调地址

接口都挂在 `https://copilot.tencent.com` 下。三步请求共用这组头：

```
Content-Type: application/json
Accept: application/json, text/plain, */*
X-Requested-With: XMLHttpRequest
User-Agent: WorkBuddy/5.8.3
Origin: https://www.codebuddy.cn
Referer: https://www.codebuddy.cn/
```

1. 申请登录：`POST /v2/plugin/auth/state?platform=CLI`，body 为 `{}`。返回 `data.state`、`data.authUrl`。
2. 让用户在浏览器打开 `authUrl` 登录。
3. 轮询：`GET /v2/plugin/auth/token?state=<state>`，间隔 2～3 秒，10 分钟内有效。
   - `code == 11217`：还没登录，继续轮询。
   - `code == 0`：`data.accessToken`、`data.refreshToken`、`data.expiresAt`、`data.domain`。
   - 其他 code：失败。
4. 取昵称（可选）：`GET /v2/plugin/login/account?state=<state>`，加 `Authorization: Bearer <accessToken>`，返回 `data.nickname`。

`uid` 取自 accessToken 这个 JWT 的 payload，`expiresAt` 缺省时取 JWT 的 `exp`。

### 刷新

`POST https://copilot.tencent.com/v2/plugin/auth/token/refresh`，body `{}`。在登录请求头的基础上再加：

```
X-Refresh-Token: <refreshToken>
X-Auth-Refresh-Source: workbuddy
X-User-Id: <uid>
X-Domain: <登录返回的 domain；现网三个号都是 www.codebuddy.cn>
X-CodeBuddy-Request: 1
Accept-Language: zh-CN
```

返回 `data.accessToken`、`data.refreshToken`（有的版本多包一层 `data.data`）。refresh token 每次刷新都会换新，旧的立即作废，新值必须写回。HTTP 401 表示要重新登录。

### 对话

`POST <base>/v2/chat/completions`，请求和响应都是 OpenAI 格式，响应固定走 SSE。

| 身份 | base | X-Domain |
|---|---|---|
| cli | `https://copilot.tencent.com` | `copilot.tencent.com` |
| workbuddy（桌面版） | `https://copilot.tencent.com` | `copilot.tencent.com` |
| vscode | `https://www.workbuddy.cn` | `www.workbuddy.cn` |

**会话 ID 头**（三种身份都要发，缺了上游返回 400 / `11-128 conversation id missing`）：

- `X-Conversation-ID`：带连字符的 UUID（vscode 身份用 32 位 hex）。cli 身份同一会话要固定，用 `sha256(uid + "|" + 会话键)` 派生；没有会话键就每次请求新生成。
- `X-Conversation-Request-ID`：32 位 hex，同一轮对话（含重试）复用。cli 和桌面版另发 `X-Root-Request-ID`，值相同。
- `X-Conversation-Message-ID`、`X-Request-ID`：32 位 hex，每次请求新生成（vscode 身份的 `X-Request-ID` 等于 `X-Conversation-Request-ID`）。

**cli 身份请求头**（不发设备 token）：

```
Content-Type: application/json
Accept: application/json
Authorization: Bearer <accessToken>
X-User-Id: <uid>
X-Domain: copilot.tencent.com
User-Agent: CLI/2.168.2 CodeBuddy/2.168.2
X-IDE-Type: CLI
X-IDE-Name: CLI
X-IDE-Version: 2.168.2
X-Product: SaaS
X-Agent-Intent: craft
X-Agent-Purpose: conversation
X-Agent-Runtime: other
X-Agent-Type: main
X-Private-Data: false            # 企业号为 true
x-stainless-lang: js
x-stainless-package-version: 6.25.0
x-stainless-os: Windows
x-stainless-arch: x64
x-stainless-runtime: node
x-stainless-runtime-version: v22.21.1
x-stainless-retry-count: 0
x-stainless-timeout: 1200
X-Trace-ID / traceparent / b3 / X-B3-TraceId / X-B3-SpanId / X-B3-ParentSpanId / X-B3-Sampled: 1
Content-Encoding: gzip
```

cli 身份的请求体还要：删掉 `metadata`、`conversation_id`、`previous_response_id`；加 `"cache_retention": "long"`；JSON 紧凑序列化后 gzip 压缩。

**桌面版身份请求头**：

```
Content-Type: application/json
Accept: application/json, text/plain, */*
X-Requested-With: XMLHttpRequest
Origin: https://www.codebuddy.cn
Referer: https://www.codebuddy.cn/
X-CodeBuddy-Request: 1
Accept-Language: zh-CN
Authorization: Bearer <accessToken>
X-User-Id: <uid>
X-Domain: copilot.tencent.com
User-Agent: WorkBuddy/5.8.3 WorkBuddy/5.8.3 CLI/2.161.0
X-IDE-Type: WorkBuddy
X-IDE-Name: WorkBuddy
X-IDE-Version: 5.8.3
X-Product: SaaS
X-Private-Data: true
X-Agent-Intent: craft
X-Agent-Purpose: conversation
X-Agent-Type: main
X-Trace-ID / traceparent / b3 / X-B3-TraceId / X-B3-SpanId / X-B3-Sampled: 1
X-Device-Token: <桌面客户端的设备 token，有才发>
```

**vscode 身份请求头**：浏览器那组头与桌面版相同，另外：

```
User-Agent: VSCode/1.119.0 CodeBuddy/4.12.39997873
X-IDE-Type: VSCode
X-IDE-Name: VSCode
X-IDE-Version: 1.119.0
X-Product-Version: 4.12.39997873
X-Env-ID: production
X-Product: SaaS
X-Domain: www.workbuddy.cn
X-Agent-Intent: craft
X-Agent-Type: main
X-Request-Trace-Id: <带连字符的 uuid4>
X-Model-ID: <model>
monitor_promptPrepareStartTime / monitor_httpSendTime: <当前毫秒>
X-Trace-ID / b3（四段）/ X-B3-TraceId / X-B3-ParentSpanId / X-B3-SpanId / X-B3-Sampled: 1
X-Device-Token-Error: sdk_not_initialized     # 个人号且没有设备 token 时
```

国内版 vscode 身份不发 `X-Private-Data`。

**请求体加工**（三种身份共用，见 `build_upstream_body`）：

- 规范角色；第一条不是 system 时补一条 system。
- 删掉 `_` 开头的私有字段。
- 修工具调用配对：合并相邻的 tool_calls、把被打断的工具结果重新排回去、清掉没有结果的孤立调用。不修的话这段会话之后每一轮都会被上游拒绝。
- `max_completion_tokens` 转成 `max_tokens`；`gpt-` 模型的 `max_tokens` 不小于 16；缺省时按模型补默认值。
- DeepSeek：客户端没关思考时补 `thinking: {type: enabled}`，并补 `reasoning_effort`（只开 thinking 上游不出推理）。思考开启时每条 assistant 历史都要有 `reasoning_content`。
- glm-5.1 这类必须带档位的模型，缺档位时补上。
- `stream: true`，`stream_options: {include_usage: true}`。

### 凭据 JSON（粘贴导入同此格式）

```json
{"uid": "", "accessToken": "", "refreshToken": "", "expiresAt": 0, "domain": "copilot.tencent.com", "nickname": ""}
```

---

## Trae

### 登录：授权码 + PKCE，需要回调地址

**第 1 步：在浏览器打开授权页**

`https://www.trae.cn/authorization?` 加以下参数：

| 参数 | 值 |
|---|---|
| client_id | `ono9krqynydwx5` |
| login_version | `1` |
| auth_from | `trae` |
| login_channel | `native_ide` |
| plugin_version | `2.3.83560` |
| auth_type | `local` |
| hide_saas_login | `true`（只允许个人号） |
| redirect | `0` |
| login_trace_id | 本次登录的 state |
| auth_callback_url | 回调地址 |
| machine_id / x_machine_id | 32 位随机 hex |
| device_id / x_device_id | 16 位随机数字，首位非 0 |
| x_device_type / x_os_version | `windows` |
| x_device_brand | `PC` |
| x_env | 空 |
| x_app_version | `3.3.100` |
| x_app_type | `stable` |
| code_challenge | `base64url(sha256(verifier))` |
| code_challenge_method | `S256` |
| channel_name | `common` |

同时生成一把 P-256 设备密钥，公钥（SPKI PEM）在换 token 时提交，私钥随凭据保存。

**第 2 步：读回调参数**

Trae 跳到 `auth_callback_url` 时带回：

- `loginTraceID`（或 `login_trace_id`、`state`）：必须等于本次 state。
- `authCodeInfo`：JSON 字符串，`{"AuthCode": "...", "ExpireAt": ...}`。
- `host`：换 token 用的主机，只接受 `api.trae.cn`、`api.trae.com.cn`；缺省 `https://api.trae.cn`。
- `userInfo`（JSON，只拿来显示昵称，不作身份依据）、`userRegion`。
- `error` 或 `error_code` 非 0：授权被拒。
- 也可能直接带 `accessToken` + `refreshToken`。这种情况跳过第 3 步，直接调 GetUserInfo 取 uid。

**第 3 步：用授权码换 token**

`POST <host>/trae/api/v3/oauth/ExchangeToken`，头为 `Content-Type: application/json`、`x-cloudide-token:`（空值）。

```json
{
  "ClientID": "ono9krqynydwx5",
  "AuthCode": "<AuthCode>",
  "CodeVerifier": "<verifier>",
  "IDEVersion": "3.3.100",
  "DeviceInfo": {
    "DeviceID": "<device_id>", "MachineID": "<machine_id>",
    "PlatformCode": "IDE_PC", "DeviceType": "PC", "ClientVersion": "3.3.100",
    "DeviceName": "", "DeviceModel": "", "DeviceCPU": "",
    "OSInfo": "windows", "OSVersion": "windows", "DeviceBrand": "PC",
    "DevicePublicKey": "<SPKI PEM>", "AppType": "stable", "ChannelName": "common"
  }
}
```

响应字段可能直接在顶层，也可能包在 `Result` 里：`Token`、`RefreshToken`、`UserID`、`ScreenName`、`TokenExpireAt`（毫秒）、`RefreshExpireAt`（毫秒）。出现 `ResponseMetadata.Error`、`Error`，或 `Code` 非 0，都算失败。企业号要拒绝。

**第 4 步：没拿到 UserID 时查用户信息**

`POST https://api.trae.com.cn/cloudide/api/v3/trae/GetUserInfo`

头：`x-cloudide-token: <Token>`、`Authorization: Cloud-IDE-JWT <Token>`。body：`{"ReqSource": "IDE", "IDEVersion": "3.3.100"}`。返回 `UserID`、`ScreenName`。

### 刷新

`POST https://api.trae.com.cn/cloudide/api/v3/trae/oauth/ExchangeToken`，不带鉴权头。注意这个路径和登录换 token 的路径不同。

```json
{"ClientID": "ono9krqynydwx5", "RefreshToken": "<refresh>", "ClientSecret": "-", "UserID": "<uid>"}
```

返回 `Result.Token`、`Result.RefreshToken`、`Result.TokenExpireAt`（毫秒）、`Result.RefreshExpireAt`（毫秒）。refresh token 每次都会换新，必须写回。国内版刷新不需要设备签名（Python 注释：国内版不带签名也能刷新）。连续失败要退避：从 30 秒起指数增长，上限 30 分钟。

### 对话

`POST https://trae-api-cn.mchost.guru/api/ide/v1/llm_raw_chat`

`api.trae.com.cn` 不承接 `/api/ide/v1/*`，打过去是 404。

```
X-App-Id: 6eefa01c-1036-4c7e-9ca5-d891f63bfcd8
x-plugin-channel: icube-ai
x-ide-version-code: 20260212
x-ide-token: <Token>
Authorization: Cloud-IDE-JWT <Token>
Content-Type: application/json
Accept: application/json
User-Agent: Trae CN/3.4.3
X-Device-Cpu: Intel
X-Device-Id: <登录时的 device_id>
X-Machine-Id: <登录时的 machine_id>
X-Device-Brand: <URL 编码>
X-Device-Type: windows
X-Os-Version: <URL 编码>
X-Request-Id: <每次请求新的 uuid4>
```

`x-ide-token` 和 `Authorization` 携带同一个 token。

**请求体**：

```json
{
  "model_name": "<model_list 里的名字>",
  "stream": true,
  "messages": [{"role": "system", "content": [{"type": "text", "text": "..."}]}, "..."],
  "parameters": {"max_tokens": 0, "reasoning_effort_level": "high", "temperature": 0, "top_p": 0, "stop": []}
}
```

- `content` 必须是 parts 数组；纯字符串会返回 400。
- 图片用 `{"type": "image_url", "image_url": {"url": "data:image/png;base64,..."}}`，只能放在 user 消息里，单张不超过 5 MiB，单次请求合计不超过 10 MiB。
- 即使 `stream: false`，上游也返回 SSE，所以固定发 `true`，非流式客户端由网关聚合。
- 推理档位：内置模型用 `reasoning_effort_level`（light / high / extra_high），外部模型用 `reasoning_effort`（low / medium / high / xhigh）。
- 模型名用错时，上游返回 HTTP 200 加 `event:error`，code 4023。可用模型列表：`POST <同一主机>/api/ide/v1/model_list`。

### 工具调用（Trae 没有结构化工具协议，全靠文本）

> **工具调用协议已变更。** 历史里的工具调用必须用上游原生的 `function_call` 形状（`name` 必填），`role: tool` 保留角色和 `tool_call_id`，不要把标记文本写进历史。早期把历史拍平成 `[assistant 请求调用工具]` 文本的做法已证伪：模型会照着模仿，把调用当正文吐出来，且修了会复发。完整格式与实测见 `docs/open-issues.md` 的「实现约束」一节。

**收回来：**

1. 在 `response` 文本里找 `<|FunctionCallBegin|>…<|FunctionCallEnd|>`，中间的 JSON 解析成 `tool_calls`。可能是数组、单个对象，或 `{calls: [...]}`；参数字段可能叫 `parameters`、`arguments`、`input` 或 `args`。
2. 标记会被切在两帧之间：缓冲区末尾如果可能是开标记的前缀就先压住，下一帧确认不是再放出。缓冲上限 256 KiB。
3. JSON 解析失败、工具名不在声明里、或标记没闭合时，原样当正文放出，不吞字。
4. 模型偶尔会照着历史格式复述 `[assistant 请求调用工具]`（也有 `<assistant 请求调用工具>`）加一个 JSON 数组，后面可能带 DSML 闭合标签残片。整段正文恰好是这种形状、并且工具名都在声明里，才还原成 tool_calls。外层合法但内层参数不是合法 JSON 时，丢弃这次调用并返回错误，不执行工具。
5. 发出过工具调用时，`finish_reason` 改成 `tool_calls`。

### 响应 SSE 帧

| event | data | 转成 OpenAI |
|---|---|---|
| `metadata` | `{session_id, model}` | 第一个 chunk，`delta.role = assistant` |
| `output` / `message` | `{response, reasoning_content, tool_calls?}` | `delta.content`、`delta.reasoning_content`，工具标记按上一节处理 |
| `token_usage` / `usage` | `{prompt_tokens, completion_tokens, total_tokens, cache_read_input_tokens, cache_creation_input_tokens, reasoning_tokens}` | `usage`；`cached_tokens` 取 `cache_read_input_tokens` |
| `notify_usage` | 额度信息 | 不输出 |
| `progress_notice` | JSON 字符串，如 `"Processing_<ts>"` | 不输出，不能当对象解析 |
| `done` | `{finish_reason}` | 冲刷缓冲后输出最后一个 chunk |
| `error` | `{code, message, error}` | 按下表映射成错误 |

流在没有 `done` 帧的情况下提前结束时，也要冲刷缓冲并补一个结束 chunk。

### 错误码

| code | HTTP | 处理 |
|---|---|---|
| 1001 | 401 | 鉴权失败，刷新 token 后重试 |
| 4001 | 400 | 参数错误，直接返回客户端，不重试 |
| 4023 | 400 | 模型未知，不换号 |
| 4008 | 429 | 免费额度用尽，冷却这个号 |
| 4015 / 4019 | 403 | 风控，只冷却这个号，结束当前请求 |
| 3003 | 502 | prompt pipeline 失败 |

### 凭据 JSON（粘贴导入同此格式）

```json
{"uid": "", "token": "", "refresh_token": "", "expired_at": 0, "refresh_expired_at": 0,
 "host": "https://api.trae.cn", "device_id": "", "machine_id": "", "privateKeyPEM": ""}
```

---

## 这些已经收成上面的实现项

Trae 回调认 `loginTraceID`、`utils.generateP256()`、多 Key 的 429 冷却，都按文首「要新增和要改的文件」做，不要再当成未决问题另起一套。

刷新会作废旧的 refresh token。同一个号如果还登录在官方桌面客户端上，两边轮流刷新会互相踢下线。实现时不要拿现网那三个号去试刷新。
