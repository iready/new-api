# 上游账号：凭据归账号，渠道只绑定

本文是实现规格。按这里改，不要再把引用行写进 `channels.key`，也不要分步双写。

## 已经定的

- 同一个账号允许被多个渠道同时绑定。刷新、冷却、停用、`needs_login`、签到、余额都按账号一份，不按渠道各存一份。
- 凭据的主人是 `upstream_accounts`。渠道通过 `channel_upstream_accounts` 指向账号。provider 插件渠道的 `channels.key` 不再放凭据，也不放 `plugin_credential_ref`。
- 现网 MySQL 里已经有凭据行。启动时一次性搬进账号表并清掉这些渠道的 key。搬完之后只有账号表能写凭据。不保留「key 里一份、表里一份」。
- 只动会登录、会刷新的 provider 插件（现在是 workbuddy、trae）。其它 type 61 渠道如果用的是静态 key，继续走 `channels.key`，本文不改它们。
- 本仓库禁止 `go build`（`.cursor/hooks/stopGoBuild.py`）。改完用现有测试编译方式以外的手段自查；不要为了验证去跑 `go build`。

## 为什么必须是账号表

WorkBuddy 和 Trae 的 refresh token 会轮换，旧的马上失效。同一个号若在两个渠道各存一行凭据，一边刷新，另一边作废。账号表是为了让刷新只发生一次。

现在的「上游账号」页只是把 `channels.key` 里的 `plugin_credential` 行扫出来展示（`controller/upstream_account.go` 的 `upstreamAccounts`）。刷新在渠道锁里把新行写回 `channel.Key`（`service/provider_plugin.go` 的 `refreshPluginCredentialLine`）。冷却、停用按下标写在 `ChannelInfo.MultiKeyCooldownUntil` 和 `MultiKeyStatusList`（`model/channel.go`）。删渠道或改 key 会 `RevokePluginCredentials`。这些在「一个渠道独占一行凭据」时成立，共享之后全部会串号或把别的渠道登出。

## 两张表

### `upstream_accounts`

一行是一个上游号。唯一键 `(plugin, account_id)`。`account_id` 为空拒绝落库，登录结果没有 `account_id` 直接失败。

| 列 | 含义 |
|---|---|
| `id` | 内部主键 |
| `plugin` | 插件 key，如 `workbuddy`、`trae` |
| `account_id` | 插件给出的账号 id，和 `plugin` 一起唯一 |
| `label` | 给人看的名字 |
| `credential` | 现在那一行 `plugin_credential` 的完整 JSON。`data`、`headers`、`query` 仍在里面，插件自己的签到字段继续放在 `data` 里，不另拆列 |
| `expires_at` | 与凭据里的到期一致，方便扫描。以凭据为准，这列是同一份值 |
| `needs_login` | 只有重新登录才能用。和下面的 `status` 是两件事 |
| `status` | 人的开关和系统自动停用。取值沿用渠道：`1` 启用，`2` 手动停用，`3` 自动停用（`common.ChannelStatusEnabled` 等） |
| `disabled_reason` | 自动停用的原因。手动停用不靠刷新或登录清掉 |
| `disabled_time` | 进入当前非启用状态的时间 |
| `cooldown_until` | 429 停手到这个 unix 秒。账号仍是启用，只是这段时间不被选中 |
| `proxy` | 这个号打上游用的代理。共享账号只有一个出口，不跟渠道走 |
| `base_url` | 登录时所在渠道的 base URL。刷新、签到、撤销用它 |
| `plugin_config` | 登录时所在渠道的插件配置。刷新、签到、撤销用它 |
| `balance_detail` | 现在 `other_info.balance_detail` 里按 key 下标存的那份余额，改挂在账号上 |
| `balance_updated_time` | 上次查到余额的时间 |

状态不要揉成一个字段：

- 管理员在上游账号页把号停用：写 `status = 2`。登录成功、刷新成功、冷却到期都不得把它改回启用。
- 上游拒绝、需要重新登录：写 `needs_login = true`，并把 `status` 设为自动停用，原因用现有的 `ChannelStatusReasonPluginNeedsLogin`。重新登录成功只清除「因为没登录而被自动停用」这一条，与现在 `enablePluginLoginChannel` 的做法相同。
- 429：只写 `cooldown_until`。不改 `status`，不停用渠道。
- 渠道不想用这个号：删绑定。不在绑定上再做一套启用开关。

### `channel_upstream_accounts`

| 列 | 含义 |
|---|---|
| `channel_id` | 渠道 |
| `account_id` | `upstream_accounts.id` |
| `sort` | 在这个渠道里的轮询顺序，从 0 起 |

唯一键 `(channel_id, account_id)`。没有 status、没有冷却、没有凭据。

渠道上留下的、仍然属于渠道的东西：分组、模型、优先级、权重、倍率、渠道自己的启用/停用、转发用的 base URL、`MultiKeyMode`、轮询下标。轮询下标是「这个渠道上次选到第几个绑定」，继续放在 `ChannelInfo.MultiKeyPollingIndex`。它不是账号状态。

`MultiKeyStatusList`、`MultiKeyDisabledReason`、`MultiKeyDisabledTime`、`MultiKeyCooldownUntil` 对这类渠道不再使用。迁移时清掉。

## 请求时怎么选号

路由先选渠道，这一步不变。渠道选中之后，若它是本文范围内的 provider 插件渠道，不再读 `channel.Key`：

1. 按 `sort` 取出绑定的账号。
2. 丢掉 `status != 1`、`needs_login`、`cooldown_until` 未到的。
3. 按渠道现有的 `MultiKeyMode` 在剩下的里面随机或轮询。轮询下标仍写在渠道上。
4. 用选中账号的 `credential` 当现在的凭据行，交给现有的转发（`relay/channel/providerplugin/adaptor.go` 里 `FreshPluginCredentialLine` 之后的头部设置）。
5. 一个都没有，且全是冷却：对客户端回 429，与现在 `GetNextEnabledKey` 全部冷却的分支一致。
6. 一个都没有，且是停用或需要登录：渠道按「没有可用 key」处理，与现在全部 key 禁用时把渠道标成自动停用相同。写渠道状态的函数和写账号状态的函数分开，不要在选号时顺便改账号。

转发用的是渠道的 base URL、分组和模型。刷新用的是账号上记下的 `base_url`、`proxy`、`plugin_config`。两边不要混。WorkBuddy 刷新域名来自凭据里的 domain，这是插件内部的事，主机只负责把账号上的这三项传进 `CallRefresh`。

## 每个动作只有一个写入入口

| 动作 | 谁写 | 写哪里 | 不写哪里 |
|---|---|---|---|
| 登录完成 | `StorePluginLoginCredential` | 按 `(plugin, account_id)` 插入或覆盖账号行，并保证当前渠道有一条绑定 | 不写 `channels.key` |
| 刷新成功或 `relogin` | `refreshPluginCredentialLine` | 只更新该账号的 `credential`、`expires_at`、`needs_login`、`status` | 不回写渠道 key，不改其它绑定 |
| 后台到期刷新 | `RefreshExpiringPluginCredentials` | 扫账号表，不再扫渠道 key 行 | |
| 429 | 现在的 `MarkMultiKeyCooldown` | 写该账号的 `cooldown_until` | 不改渠道 `ChannelInfo`，不停用 |
| 401 等自动停用 | `DisablePluginCredentialForLogin`、`handlerMultiKeyUpdate` 里针对凭据的分支 | 写该账号的 `status` / `needs_login` | 不按 key 下标改渠道 |
| 管理员启用/停用账号 | 上游账号页 | 只改账号 `status` | 不改渠道，不解绑 |
| 签到、查余额 | `provider_plugin_scheduled.go`、`UpdateChannelBalanceDetail` 的插件路径 | 按账号跑一次，余额写入账号的 `balance_detail` | 不按「渠道 × 下标」各跑一次，不写 `other_info.balance_detail.keys` |
| 解绑 | 上游账号页或渠道编辑 | 删 `channel_upstream_accounts` 一行 | 不撤销凭据，不改账号 |
| 删除账号 | 上游账号页 | 同一事务删掉该账号的全部绑定，再删账号行；提交后按账号上的 proxy / base_url / plugin_config 调插件 `revoke` | 不留悬空绑定 |
| 删除渠道 | 现有删渠道 | 只删这个渠道的绑定 | 不调用 `RevokeDeletedChannelCredentials` 去登出账号 |
| 复制渠道 | 现有复制 | 复制绑定，指向同一批账号 | 不再走 `DropPluginCredentials` 把凭据从 key 里剥掉（key 里本来就没有） |

锁和 singleflight 的键改成账号，不再是 `channelID` 加凭据原文：

- `WithPluginCredentialRefreshLock` 的 MySQL `GET_LOCK` 名字最长 64。用 `napi:acct:` 加上 `sha256(plugin + "\n" + account_id)` 的前 32 位十六进制。PostgreSQL advisory lock、SQLite 进程锁同样以这个哈希为键。
- `PluginCredentialRefresher` 的 singleflight 用同一个哈希。凭据行每次刷新都会变，不能再拿行内容当键。

登录覆盖同一 `(plugin, account_id)` 时直接更新凭据。现在 `StorePluginLoginCredential` 禁止同一个号出现在另一条凭据上，那条检查删掉，改成更新账号并补上绑定。

## 缓存

沿用渠道内存缓存，不引入 Redis。`model/channel_cache.go` 的 `SyncChannelCache` 同一拍把账号和绑定载入内存 map。本节点写完账号（刷新、冷却、登录、停用）后立刻改这份 map，和 `MarkMultiKeyCooldown` 写完后改 `channelsIDM` 一样。别的节点靠现有同步周期看见。

选号和转发读缓存里的账号。缓存没有这条账号时，当这个绑定不可用，不要回退去读 `channels.key`。

## 一次性迁移

在数据库迁移之后、开始接请求之前跑一次。只处理 type 为 `ChannelTypeTaskPlugin`、插件是 workbuddy 或 trae、key 里能 `jsplugin.ParseCredential` 的渠道。

对每个这样的渠道，按 key 行顺序：

1. 解析出凭据。`account_id` 为空则整次迁移失败并记日志，不要生成临时 id。
2. 已有相同 `(plugin, account_id)`：保留 `expires_at` 更晚的那条凭据；一样晚则保留 `needs_login` 为 false 的。`proxy`、`base_url`、`plugin_config` 用先写入的那条渠道的值，后面的渠道不覆盖。
3. `status`：该 key 下标在 `MultiKeyStatusList` 里是手动停用则记手动停用；是自动停用或 `NeedsLogin` 则记自动停用并带上原因；否则启用。同一账号被多行以不同状态写入时，手动停用优先于自动停用，自动停用优先于启用。
4. `cooldown_until` 取这些行里最晚的一个。
5. 余额从 `other_info.balance_detail.keys[下标]` 搬到账号。同一账号已有余额则不覆盖。
6. 按行序插入绑定，`sort` 从 0 递增。
7. 该渠道的 `Key` 置空，`IsMultiKey` 按绑定数量设置（多于 1 则为 true），清掉四个按下标存的 map。渠道启用状态不动。

静态 key 和凭据行混在同一个渠道里：迁移失败并留下 key 不动，打日志。不要猜哪一行算账号。这类渠道本就不该出现；出现了先人工拆。

迁移成功后，`CheckSubmittedPluginCredentials` 对这两个插件改为：渠道 key 必须为空，凭据只能通过登录或导入进账号表。

## 导入导出

导出以账号为行，不再按渠道把凭据行重复导出。文件里是账号的凭据、插件、`account_id`，以及它绑定的渠道 id 列表。

导入按 `(plugin, account_id)` 覆盖账号凭据，并补上文件里的绑定。缺渠道则只入库不绑定。不再把凭据 merge 进 `channels.key`（`controller/upstream_account_transfer.go` 的 `mergeCredentialLine` 删除）。

## 要改的代码

凭据来源现在集中在 `pluginCredentialKeyLines`（`service/provider_plugin.go`）。这两个插件的所有调用都改成读账号表或绑定，不要留一条「解析 key 行」的旁路。

| 文件 | 改什么 |
|---|---|
| `model/` 新文件 | 两张表、按 id 加锁更新、内存 map、随 `SyncChannelCache` 装载 |
| `model/channel.go` | `GetNextEnabledKey`、`MarkMultiKeyCooldown`、`handlerMultiKeyUpdate`、`WithPluginCredentialRefreshLock` 对这两个插件改走账号。其它渠道的多 key 逻辑不动 |
| `model/channel_balance.go` | 插件余额改写账号；渠道 `balance_detail.keys` 不再为这两个插件使用 |
| `service/provider_plugin.go` | 刷新、到期扫描、撤销、`FreshPluginCredentialLine`、`PluginModelListKey` 的入参从 `(channelID, keyIndex, line)` 改为账号 id |
| `service/provider_plugin_login.go` | 登录写入账号并绑定；删掉「同一账号不能出现第二次」 |
| `service/provider_plugin_scheduled.go` | 调度键从渠道下标改为账号 id，同一个号只签到一次 |
| `relay/channel/providerplugin/adaptor.go` | 选号之后拿账号凭据 |
| `relay/channel/task/jsplugin/credential.go` | 若这两个插件也会走到这里，同样按账号取凭据；静态 key 的任务插件不动 |
| `controller/upstream_account.go` | 列表、签到、余额改为账号维度。请求体用账号 id，不再用 `channel_id + key_index` |
| `controller/upstream_account_transfer.go` | 导入导出改为账号表 |
| `web/src/features/upstream-accounts/` | 列表和操作对准账号 id；展示绑定了哪些渠道 |

删渠道、改渠道、复制渠道里调用 `RevokeDeletedChannelCredentials`、`RevokeRemovedChannelCredentials`、`DropPluginCredentials` 的地方：对这两个插件改为只动绑定表。

相关测试按新模型改断言，不要为了让旧测试通过而保留 key 行写入：`service/provider_plugin_test.go`、`service/provider_plugin_token_test.go`、`controller/provider_plugin_test.go`、`relay/channel/task/jsplugin/credential_test.go`。

## 不要做

- 不把 `{"type":"plugin_credential_ref",...}` 写进 `channels.key`。
- 不做「先建表、转发仍读 key」的过渡。迁移和写入切换同一次完成。
- 不在绑定上再存启用、冷却、`needs_login`。
- 不按渠道各存一份代理。共享账号只有账号上的那一个 `proxy`。
- 删除渠道不撤销凭据。撤销只发生在删除账号。
- 不改 workbuddy / trae 插件协议，不改 `plugins/tasks/*/plugin.js` 的登录和刷新约定。
- 不把静态 key、任务插件、非这两个插件的 type 61 渠道迁进账号表。
