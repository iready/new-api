# 待解决的问题

这份文档只记录**还没解决**的问题。已修好的不在里面。

每一条包含：现象、根因（已核实）、代码位置、修法建议、验证方式。事实来自对运行库和源码的实际查询。

最后更新：2026-12-01。

---

## 问题一：`default` / `svip` 分组里 Trae 容量是配置性单点

### 现象

`default` 分组能服务 `deepseek-v4.1-flash` 的插件渠道（2026-12-01 实测）：

```
channel 19  wb-mm_free    status=2 OFF
channel 20  wb-zyq_free   status=2 OFF
channel 14  trae-zyq      status=1 LIVE   ← 唯一 trae
channel 18  wb-wjy_free   status=2 OFF
channel 22  wb-lglr-1     status=1 LIVE
channel 13  wb-wjy        status=1 LIVE
channel 21  wb-wjy-glm    status=2 OFF
channel 17  wb-mm         status=1 LIVE
channel 16  wb-zyq        status=1 LIVE
```

`default`/`svip` 里只有渠道 14 是 Trae；渠道 15（`trae-ross`）在 `可近号池` 分组，这两个分组的用户用不到。

### 根因

配置问题，不是代码 bug。Trae 的备用容量被分组隔离了。

### 修法

把渠道 15 加入 `default` 分组（走管理页面改，会自动维护 `abilities` 表）。直接改库必须手工补 `abilities` 行，否则路由用旧索引。

---

## 问题二：Trae 无 prompt 缓存命中

### 现象

Trae 渠道的 `cache_read_input_tokens` 恒为 0，账号页和日志里看不到缓存命中。

### 已核实的根因

**上游不返回，不是插件漏传参数。** 实测证据：

1. 40k token prompt，连发 6 次相同请求（含带会话头的变体），`cache_read_input_tokens` 和 `cache_creation_input_tokens` 全部为 0；
2. `metadata` 帧里 `prompt_cache_pool_record: null`——Trae 自己的缓存池记录是空的；
3. `extra_info` 帧里 `input_token: 21`，而 `token_usage` 的 `prompt_tokens: 40037`。21 是本轮新增内容的 token 数，说明上游内部有增量处理，但没有折算成缓存命中回报；
4. `provider_model_name: "ep-20261019181941-f5knh"` 是火山引擎的 endpoint ID——SOLO 把请求转给第三方模型服务，缓存由那一层决定，而那一层没回传命中数。

对比 WorkBuddy（命中 99.99%）需要显式传会话头：

```js
// X-Conversation-ID is stable across the turns of one session, and the
// upstream scopes its prefix cache per conversation id
"X-Conversation-ID": utils.sha256(seed).slice(0, 32),  // uid + 消息头
```

Trae 插件没有任何会话头，但**实测加上也无效**：`X-Conversation-Id` 头和 body 里的 `session_id` 都试过，上游不认。

### 待决定

| 选项 | 状态 |
|---|---|
| 传会话 ID 换缓存 | 已实测无效，这条路走不通 |
| 从 `extra_info.input_token` 推算命中 | 不建议：21 vs 40037 的口径不明，可能只是本轮增量，编造数字会让计费和统计失真 |
| 接受无缓存 | 当前状态 |

需要确认的是：是否接受「Trae 渠道无缓存」这个事实，还是继续找上游是否有未公开的缓存开关（例如某个 `parameters` 字段或版本头组合）。后者需要在客户端抓包对比——Trae 桌面客户端本身可能带了我们不知道的字段。

### 验证脚本

`deploy-test/probe-trace-cache.py`（6 次调用对比）、`deploy-test/dump-trace-frames.py`（打印所有带计数的帧）。

---

## 问题三：Trae 同出口 IP 多号签到触发 `9074` 风控

### 现象

2026-12-01 实测：账号 5 签到成功（`checked_in: true, did_checked_in: true`），账号 4 随后调用 `/trae/api/v2/ug/checkin_credits/claim` 持续返回：

```json
{"code":9074,"message":"当前参与用户太多，请稍后再试"}
```

### 已核实的根因

1. 用 `model-hub` 的 `Trae CN/3.4.3` 请求头对照测试同样返回 `9074`，确认**不是请求头或接口参数问题**，而是 Trae 活动接口针对同出口 IP / 并发签到的风控限流（账号 4、5 当前均未配代理 `proxy=''`）。
2. 代码侧的三处掩盖/误报问题已修复（`plugins/tasks/trae/plugin.js` 保留 `claim` 失败原文与错误码、不再被 `/status` 的 `"success"` 覆盖，且不再把 HTTP 非 2xx/空体误判为 `checked`；`controller/upstream_account.go` 回读 `checkin.state == "failed"` 时返回 `ok: false` 与真实原因）。

### 修法

未解决的是上游风控本身：在「上游账号」页给不同 Trae 账号配置独立 `proxy`（走不同出口 IP），或等定时任务错峰重试（`service/upstream_account_scheduled.go` 每日最多重试 3 次，间隔 20~30 分钟）。

---

## 实现约束（改代码前必须遵守）

这些不是待办，是踩坑验证出的硬约束，违反会立刻出问题。

### 429 限流与 4026 策略（已定型）

- `service/relay_error.go`：`shouldParkPluginKey` 仅对 HTTP `429` 触发短冷却（默认 `120s`，有 `Retry-After` 则钳位到 `60s ~ 300s`），**不解析**报错文本里的日重置日期。
- `4026`（Trae 上下文超限）属于请求侧问题，不打冷却。
- 不因余额刷出为 0 自动整号禁用（避免误停同账号下仍可用的免费模型）。

### Trae 积分口径（已实测核实）

- SOLO（`/api/agent/v3/llm_utils_chat`）SSE 响应流**不发** `event:notify_usage`，只发 `token_usage` 与 `done`。
- `/trae/api/v2/pay/ide_user_ent_usage`（`req_source: 1`）返回的就是 SOLO 实时积分（实测单次 55 token 请求后 `user_entitlement_pack_list` 与 `balance_summary[source=1]` 立即扣减）。`parseBalance` 已优先取 `balance_summary` 中 `source === 1` 口径并展开套餐包明细。

### Trae 通道：SOLO 与 IDE 互斥

| 通道 | 端点 | 认的模型 |
|---|---|---|
| IDE | `/api/ide/v1/llm_raw_chat` | 只有 4 个上代模型 |
| **SOLO**（在用） | `/api/agent/v3/llm_utils_chat` | `get_detail_param` 下发的全部（54 个，暴露 30 个） |

老模型发 SOLO → `4001 param is invalid`；新模型发 IDE → `4023 the model is unknown`。

版本头必须带：`X-Ide-Version: 0.1.52`、`X-Ide-Version-Code: 20260811`、`User-Agent: Trae/0.1.52`。老版本号只能看到上代模型。

### Trae 工具调用：三个必守格式

1. **请求体 `tools`**：`function.parameters` 必须是 **JSON 字符串**，传对象直接 400。
2. **历史 `tool_calls`**：必须用上游的 `function_call` 字段，不是 OpenAI 的 `function`。用错报：
   ```
   *idecopilot.ToolCall read field 4 'FunctionCall' error: required field Name is not set
   ```
   `name` 必填，空名的调用不能发给上游。
3. **历史 `role: tool`**：保留角色 + `tool_call_id`，`content` 是 parts 数组。**不要把标记文本写进历史**——模型会模仿，把调用当正文吐出来，且只修响应侧会复发。

实测：`function_call` + `role:tool`、`function_call` + 结果包成 user、结果与提问合并，三种形态模型都能正确理解历史。所以不需要拍平。

### 模型列表：用 get_detail_param

```
POST /api/ide/v1/get_detail_param
body: {"function":"solo_work_lite","config_names":null,"need_prompt":false,
       "current_config_info":null,"poly_prompt":true,"mode_type":null,"agent_type":null}
```

7 个字段缺一个就 400。响应解析 `config_info_list[].config_name`。

过滤内部用途的 config：`computer_use_*`、`browser_use_*`、`custom_model_*`、`*_agent`、`summary`、`sagitta`、`aquila`，以及 `display_name` 为空或 `-` 的。

`/api/ide/v1/model_list` 只返回 4 个上代模型，不要用。

### 账号模型：账号拥有凭据，渠道只绑定

- 凭据、刷新、冷却、禁用、`needs_login`、签到、余额都在 `upstream_accounts`；
- 渠道通过 `channel_upstream_accounts` 绑定，一个账号可被多个渠道绑定；
- 冷却写账号行（`model_cooldowns` 模型级，`cooldown_until` 账号级），不写渠道 key；
- 读路径只绑真字段，不用相邻列猜。

### 双实例

本地和测试机共用同一批上游账号。测试机设 `UPSTREAM_TASKS=off`，否则两边同时签到/刷余额。

---

## 测试方法（问题一用）

原问题难测是因为要触发真实 429 就得把账号额度跑光，而账号被生产流量共用。用独立分组 + 独立密钥隔离。

### 建隔离分组

```sql
UPDATE channels SET `group` = CONCAT(`group`, ',trae-lab') WHERE id = 15;

-- 直接改库要手工补路由索引
INSERT INTO abilities (`group`, model, channel_id, enabled, priority, weight)
VALUES ('trae-lab', 'deepseek-v4.1-flash', 15, 1, 19, 0);
```

### 建测试密钥

`tokens.key` 存 **SHA256(明文)**：

```bash
printf '%s' 'trae-lab-20261130' | sha256sum | cut -d' ' -f1
```

```sql
INSERT INTO tokens
  (user_id, `key`, status, name, created_time, accessed_time, expired_time,
   remain_quota, unlimited_quota, model_limits_enabled, allow_ips, used_quota, `group`)
VALUES
  (1, '<64 位哈希>', 1, 'trae-lab', UNIX_TIMESTAMP(), UNIX_TIMESTAMP(),
   -1, 0, 1, 0, '', 0, 'trae-lab');
```

### 模拟限流（不消耗真实额度）

```sql
UPDATE upstream_accounts
SET model_cooldowns = JSON_OBJECT('deepseek-v4.1-flash', UNIX_TIMESTAMP() + 120)
WHERE id = 5;
```

请求应报 429（该分组只有渠道 15），120 秒后自动恢复。

### 清理

```sql
DELETE FROM abilities WHERE `group` = 'trae-lab';
UPDATE channels SET `group` = '可近号池' WHERE id = 15;
DELETE FROM tokens WHERE name = 'trae-lab';
```

### 脚本

- `deploy-test/rehearse-lab.py` —— 建/验/清全流程，已在本机库实测跑通
- `deploy-test/report-open-items.py` —— 打印本文档跟踪的各项当前状态
- `deploy-test/show-cooldowns.py` —— 只看账号冷却

---

## 部署（改了代码才需要）

| 项 | 值 |
|---|---|
| 测试机 | `http://192.168.10.20:3000` |
| 服务 | `new-api-test`（systemd） |
| 目录 | `/home/app/new-api` |
| env | `/home/app/new-api/new-api.env`（含 `UPSTREAM_TASKS=off`） |
| 构建 | `go build -ldflags "-s -w" -trimpath -o ./build/new-api-linux .`（Go 1.26.10，`GOTOOLCHAIN=auto`，`GOSUMDB=sum.golang.org`） |
| 前端 | `cd web && ./node_modules/.bin/rsbuild.exe build` |
| 上传前 | **必须先停服务**，否则 SFTP 覆盖运行中的二进制失败 |
| 健康检查 | `GET /api/status` → `data.success == true` |

自动化命令：`D:\zyq\all-in\go\quick_cmd\ui\局域网测试服务器.yaml`，项目 `New-API测试`，子命令 `1.编译（前端+后端 Linux）` / `3.上传程序并重启`。

---

## 坑

1. **账号内存缓存**：直接改库里的 `upstream_accounts` 冷却字段需要重启服务；常规清冷却请走页面按钮或 `POST /api/upstream-accounts/cooldown/clear`（自动同步缓存）。
2. **`abilities` 要手工维护**：直接改 `channels` 的 `group`/`models` 不会同步路由索引；走管理页面会自动维护。
3. **token 存哈希**：`tokens.key` 是 SHA256 十六进制，不是明文。
4. **别在 `default`/`svip` 测**：承载真实流量，且 wb 账号额度已耗尽。
5. **`4026` 是上下文超限**（Trae），不是限流，已从冷却条件移除。
6. **两个实例两套库**：本地 `192.168.1.2:3306/newapiprod`，测试机容器内 `127.0.0.1:3306/newapiprod`，账号同一批但数据不同步。
