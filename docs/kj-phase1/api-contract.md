# 接口契约草案（提交 c2b7a9a9e）

待产品确认。售价、配额、留存期限不在本文填写。客户调用路径的请求体沿用该提交的 OpenAI 兼容格式；本文只固定计费和订阅差异。

错误响应都带请求 ID。本地四项触限使用 HTTP 429 和 `subscription_window_limit`，并带 `window`（`rolling_5h` 或 `calendar_week`）、`metric`（`tokens` 或 `requests`）。只有流水足够算出恢复时间时才带 `Retry-After`；在途用量未知时恢复时间为空，并标注待结算。

其他业务码分开，不合并成同一个错误：

- `account_rate_limit`：账户在途数或每分钟请求数
- `upstream_rate_limit`：上游 429
- `insufficient_balance`：套餐额度加可用钱包盖不住费用上界
- `model_unavailable`：模型未开放、未授权或不支持所请求模态
- `pending_reconciliation`：上游是否接单未知

## GET /api/subscription/self

现状只返回 `billing_preference`、`subscriptions`、`all_subscriptions`。改为在同一路径返回：

- 无生效套餐：`status=wallet_only`，并返回钱包余额。
- 有生效套餐：套餐实例 ID、开始时间、到期时间、包含金额额度、剩余金额额度、钱包余额、`wallet_fallback_enabled`。
- `rolling_5h` 与 `calendar_week` 各含 token 与 requests 的 `limit`、`settled`、`reserved`、`remaining`。
- 恢复时间允许为空。存在未知用量的在途任务时状态为待结算，不给虚构时间。

## PUT /api/subscription/self/preference

现状接受 `billing_preference`。改为只接受 `wallet_fallback_enabled` 布尔值，并回显生效值。默认 false。修改只影响之后的准入，不改已经在途的请求归属。

## 管理员套餐创建与更新

`POST /api/subscription/admin/plans` 与 `PUT /api/subscription/admin/plans/:id` 在支付合规已确认的前提下校验：

- `duration_unit=day` 且 `duration_value=30`
- 币种为人民币，售价为定点小数，不再写入 USD
- 包含金额额度，以及 `limit_tokens_5h`、`limit_requests_5h`、`limit_tokens_week`、`limit_requests_week` 四个正整数

`POST /api/subscription/admin/bind` 与 `POST /api/subscription/admin/users/:id/subscriptions`：该客户已有生效套餐时拒绝。开通时把售价、四项上限和包含额度做成实例快照。

## 客户账单

新增只查本人的账单查询。每条包含：请求 ID、时间、模型、模态、实际计量单位与数量、价格版本、套餐扣款、钱包扣款、结算或待核查状态、上游任务 ID（异步时）。

## 客户 Key

创建成功的响应可以带一次完整 Key。之后的列表、详情、`POST /api/token/:id/key`、`POST /api/token/batch/keys` 都不得再返回完整值。
