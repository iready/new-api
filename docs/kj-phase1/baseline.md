# 基线记录

社区提交：`c2b7a9a9e`（`origin/main`，`fix(claude): preserve per-message output_config in Claude messages (#7561)`）。

`VERSION` 为空。对外版本用这个提交号，不用浮动的 `latest` 镜像。本机 qc 服务 `new-api` 使用 SQLite、端口 3001，只用于看控制台，不是商用库。商用账本用共享 PostgreSQL。

## 许可证

- 许可证：GNU AGPL-3.0，见仓库根目录 `LICENSE`。
- `NOTICE` 要求修改版在关于、法律、页脚或署名处保留：「Frontend design and development by New API contributors.」以及指向 `https://github.com/QuantumNous/new-api` 的可见链接。
- 修改版不得把来源说成自研，并按 AGPL 第 7(c) 条标明改动。
- 对外提供网络服务时，须能提供对应源码。第三方依赖见 `THIRD-PARTY-LICENSES.md`。

## 支付合规与手工套餐

`requirePaymentCompliance`（`controller/payment_compliance.go`）在 `payment_setting.compliance_confirmed` 未确认，或条款版本不是 `v1`（`setting/operation_setting/payment_setting.go` 的 `CurrentComplianceTermsVersion`）时，直接拒绝请求。

确认入口是根用户 `POST /api/option/payment_compliance`，请求体 `{"confirmed": true}`。确认会写下条款版本、时间、操作者和管理员 IP。不允许用访问令牌确认，必须是控制台会话。

以下接口在未确认时不能调用，其中包括不扣款的手工开通：

- `POST /api/subscription/admin/plans`、`PUT /api/subscription/admin/plans/:id`、`PATCH /api/subscription/admin/plans/:id`
- `POST /api/subscription/admin/bind`
- `POST /api/subscription/admin/users/:id/subscriptions`（内部同样调用 `AdminBindSubscription`，不扣钱包）
- 客户自助支付：`/api/subscription/balance/pay`、`epay/pay`、`stripe/pay`、`creem/pay`、`waffo-pancake/pay`
- `TransferAffQuota`

`AdminBindSubscription`（`model/subscription.go`）锁用户行后按套餐创建订阅，不扣钱包。它仍然先过合规检查。

启用手工套餐前，由管理员在控制台完成一次 `v1` 条款确认。不删除、不绕过 `requirePaymentCompliance`。客户自助支付、在线充值不在首期范围，那些路由保持关闭。
