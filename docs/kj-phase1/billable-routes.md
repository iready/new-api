# 收费路由（提交 c2b7a9a9e）

标记含义：

- 沿用：路径和响应形状保留，不计套餐业务次数。
- 要改预留结算：路径保留，发上游前必须走 PostgreSQL 预留，按实际用量结算。模型未联调前不对客户开放。
- 关闭：首期不对客户提供。

协议形状都沿用 New API。下表的「要改预留结算」只表示计费必须换，不表示该路由已经可以卖。

## 客户调用

| 方法与路径 | 标记 | 说明 |
| --- | --- | --- |
| POST /v1/chat/completions | 要改预留结算 | 文本与视觉输入，流式与非流式 |
| POST /v1/completions | 要改预留结算 | 旧补全接口 |
| POST /v1/messages | 要改预留结算 | Claude 消息 |
| POST /v1/responses | 要改预留结算 | 宿主协议 openai_responses.create；仅已验证模型开放 |
| GET /v1/responses | 要改预留结算 | Responses WebSocket |
| POST /v1/responses/compact | 要改预留结算 | |
| GET /v1/responses/:response_id | 沿用 | 查询，不计套餐业务次数，须有独立频率限制 |
| POST /v1/embeddings | 要改预留结算 | |
| POST /v1/engines/:model/embeddings | 要改预留结算 | |
| POST /v1/rerank | 要改预留结算 | |
| POST /v1/images/generations | 要改预留结算 | 宿主协议 openai_image.generate |
| POST /v1/images/edits | 要改预留结算 | 宿主协议 openai_image.edit |
| POST /v1/edits | 要改预留结算 | 图像 Relay 回退 |
| POST /v1/audio/transcriptions | 要改预留结算 | |
| POST /v1/audio/translations | 要改预留结算 | |
| POST /v1/audio/speech | 要改预留结算 | |
| POST /v1/moderations | 要改预留结算 | 六家未列为能力前保持关闭 |
| GET /v1/realtime | 要改预留结算 | WebSocket；首期无联调记录则关闭 |
| POST /v1/models/*path | 要改预留结算 | Gemini 风格 |
| POST /v1beta/models/*path | 要改预留结算 | Gemini 风格 |
| POST /v1/alpha/search | 关闭 | 非六家首期能力 |
| POST /v1/video/generations | 要改预留结算 | 异步任务 |
| GET /v1/video/generations/:task_id | 沿用 | 轮询不计套餐业务次数 |
| POST /v1/videos | 要改预留结算 | 宿主协议 openai_video.create |
| GET /v1/videos/:task_id | 沿用 | 轮询不计套餐业务次数 |
| GET、HEAD /v1/videos/:task_id/content | 沿用 | 取结果，不计套餐业务次数 |
| POST /v1/videos/:video_id/remix | 要改预留结算 | |
| POST /v1/tasks/:key | 要改预留结算 | 任务插件提交 |
| GET /v1/tasks/:key | 沿用 | 查询不计套餐业务次数 |
| GET /v1/tasks/:key/artifacts | 沿用 | |
| GET、HEAD /v1/tasks/:key/artifacts/:artifact_key/content | 沿用 | |
| POST /pg/chat/completions | 要改预留结算 | 控制台试验，不得绕过预留 |
| GET /v1/models、GET /v1/models/:model、GET /v1beta/models、GET /v1beta/openai/models | 沿用 | 模型列表，不计费 |
| POST /v1/images/variations、/v1/files*、/v1/fine-tunes*、DELETE /v1/models/:model | 关闭 | 源码为 RelayNotImplemented |
| POST /v1/messages/count_tokens、POST /v1beta/models/*:countTokens | 关闭 | 源码已禁用 |
| /mj/*、/:mode/mj/* | 关闭 | 非六家首期上游 |

插件若再注册其他收费路径，与上表同一条规则：提交类要改预留结算，查询类沿用且不计套餐次数。

## 管理与资金接口

| 方法与路径 | 标记 | 说明 |
| --- | --- | --- |
| GET /api/subscription/self | 要改预留结算 | 扩展返回字段，不另做一套订阅 API |
| PUT /api/subscription/self/preference | 要改预留结算 | 改为 wallet_fallback_enabled |
| POST /api/subscription/admin/plans、PUT /api/subscription/admin/plans/:id | 要改预留结算 | 人民币、30 天、四项限额；先过支付合规确认 |
| PATCH /api/subscription/admin/plans/:id | 要改预留结算 | 启停仍过合规确认 |
| POST /api/subscription/admin/bind、POST /api/subscription/admin/users/:id/subscriptions | 要改预留结算 | 手工开通，不扣钱包；拒绝第二个生效套餐 |
| POST /api/subscription/balance/pay 及 epay、stripe、creem、waffo-pancake | 关闭 | 首期无在线支付 |
| /api/subscription/epay/notify、/return | 关闭 | 随在线支付关闭 |
| POST /api/user 自助注册、POST /api/topup | 关闭 | 首期无公开注册和在线充值 |
| POST /api/token/:id/key、POST /api/token/batch/keys | 关闭 | 重新显钥入口必须去掉 |
