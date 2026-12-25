# 计费配置可见性与价格同步：交接文档

最后更新：2026-12-01

本文写给接手「渠道计费配置」这块的人。核心是两件事：**渠道里哪些模型没有计费配置会看不见**，以及**怎么从价格来源把缺的补上**。

---

## 一、项目在哪，改动在哪

### 代码与环境

| 项 | 值 |
|---|---|
| 仓库 | `D:\zyq\kj_all_in\new-api` |
| 本地实例 | `http://127.0.0.1:3001`（qc 服务 `new-api`，`go run .`） |
| 本地数据库 | `192.168.1.2:3306/newapiprod` |
| 测试机 | `http://192.168.10.20:3000`（systemd `new-api-test`，目录 `/home/app/new-api`） |
| 测试机数据库 | 容器内 `127.0.0.1:3306/newapiprod` |

**两个实例的库不同，但 `ServerAddress` 这类全局 option 是各自库里的一份。** 判断某个值属于哪边，先确认你看的是哪个库。

### 本次改动的文件

| 文件 | 职责 | 关键位置 |
|---|---|---|
| `web/src/features/channels/components/drawers/channel-mutate-drawer.tsx` | 渠道编辑抽屉。模型选择器、未计费警告、一键修复对话框 | `billingStatusQuery`:1096、`unpricedModels`:1102、`openFixDialog`:1120、`applyFixTemplate`:1126、警告按钮 `Sync from price sources`:3524、修复对话框:5615 |
| `web/src/features/system-settings/models/model-pricing-sheet.tsx` | 添加/编辑模型计费的面板。含「从渠道模型复制计费」 | `Copy billing from another model`:1007 |
| `web/src/features/system-settings/models/ratio-settings-card.tsx` | 模型定价页的 tab 容器 | `initialTab` 属性:174、默认 tab 解析:475 |
| `web/src/features/system-settings/billing/section-registry.tsx` | 计费设置各 section 的注册表 | `?tab=` 深链解析:113、传给 `RatioSettingsCard`:121 |

### 数据模型：谁是真相

| 层 | 表 / option | 说明 |
|---|---|---|
| **真相** | `options` 里的 `billing_setting.billing_mode` 和 `billing_setting.billing_expr` | 两个 JSON 对象，`{模型名: 值}`。计费配置只在这里写 |
| 派生 | `/api/option/model_pricing` 返回的 `configured` 字段 | 由上面两个 option 拼出来，**只读**。UI 判断「有没有计费」看的就是它 |
| 路由 | `channels.models` + `abilities` | 决定某个模型能否被调用，与计费无关 |

**关键**：一个模型「能路由」不等于「客户端看得见」。`/v1/models` 会过滤掉没有计费配置的模型（`controller/model.go` 的 `ListModels` 调 `helper.HasModelBillingConfig`）。这是本次所有改动的出发点。

---

## 二、已经做了什么（现状，不是待办）

### 1. 渠道编辑器显示未计费模型

选中模型后自动查计费快照（`GET /api/option/model_pricing?model=...`），未计费的模型在警告条里列出数量。

判据：`configured` 字段数量为 0 → 未计费。

### 2. 警告条直达价格来源

警告条上的「Sync from price sources」跳到：

```
/system-settings/billing/model-pricing?tab=upstream-sync
```

该页的「选择价格来源」对话框列出：官方定价预设（basellm）、models.dev 定价预设、以及每个渠道。选来源 → 抓取 → 勾选差异 → 应用同步。

### 3. 两个辅助入口

- **添加模型面板**：「从渠道模型复制计费」——选渠道 → 选该渠道已有模型 → 复制其 tiered 表达式
- **一键修复对话框**（`applyFixTemplate`:1126）：把某个已计费模型的表达式批量应用到本渠道所有未计费模型，单次 PATCH

---

## 三、还没解决的问题

### 问题一：模型名大小写不一致时，同步找不到对应价格

**现象**

渠道里叫 `DeepSeek-V4-Pro`（大写开头），价格来源里叫 `deepseek-v4-pro`（全小写）。同步时前者匹配不到，界面上看不到它的可同步价格。

实测（直接查 basellm 源文件）：

```
"glm-5.4"               -> PRESENT  tier("standard", p * 1.19773 + cr * 0.299433 + c * 4.192057)
"deepseek-v4-pro"       -> PRESENT  tier("standard", p * 1.74 + cr * 0.145 + c * 3.48)
"deepseek-v4-pro-0813"  -> PRESENT  tier("standard", p * 0.66 + cr * 0.022 + c * 1.98)
"DeepSeek-V4-Pro"       -> absent   ← 渠道里用的就是这个名字
```

**根因**

同步按模型名做**精确字符串匹配**，`controller/ratio_sync.go` 里没有大小写归一化（只有 `models.dev` 的 hostname 判断用了 `strings.ToLower`，见 `ratio_sync.go:851`）。所以 `DeepSeek-V4-Pro` 与 `deepseek-v4-pro` 被视为两个模型。

**代码位置**

- 抓取与差异计算：`controller/ratio_sync.go` 的 `FetchUpstreamRatios`（`func FetchUpstreamRatios`，第 211 行）
- 应用：`web/src/features/model-pricing/pricing.ts` 的 `applyPriceSyncSelections`，按传入的 `name` 原样写入

**修法（推荐一种）**

在 `FetchUpstreamRatios` 计算差异时，用 `strings.EqualFold` 做一次候选匹配：精确匹配失败时，在同来源里找唯一的忽略大小写等价项。**必须要求唯一命中**——多个候选时放弃匹配，宁可不同步，也不要写错模型的价格。

**验证方式**

```powershell
# 渠道 15 的四个模型，同步后应全部出现在差异表里
python deploy-test/sync-model-pricing.py DeepSeek-V4-Pro -100
python deploy-test/check-billing-mode.py
```

`sync-model-pricing.py` 目前只做精确匹配，它会打印 `no upstream pricing found`。改完 `EqualFold` 后应能匹配成功。

### 问题二：`glm-5.4` 的价格来自第三方转售，不是官方价

**现象**

basellm 里 `glm-5.4` 的表达式是 `p * 1.19773 + cr * 0.299433 + c * 4.192057`，与 `tencent-token-plan` 的报价一致（input 1.19773 / output 4.192057）。智谱官方（`zhipuai`、`zai`）目录里**没有 glm-5.4**。

**根因**

上游只按套餐售卖该模型，没有公开的按 token 单价。basellm 采集到的 1.19773 是腾讯 token 计划的转售价。

**这是待决定项，不是待修 bug**

| 选项 | 代价 |
|---|---|
| 用 1.19773 这个转售价 | 与真实成本可能有偏差；好处是自动同步能覆盖 |
| 用同族 `glm-5.2` 的官方价（p*1.4 + cr*0.26 + c*4.4） | 同厂商口径一致；但与 glm-5.4 实际成本不符 |
| 手工定价 | 最准；但每次新增模型都要人工介入 |

当前库里的实际值（现查）：

| 模型 | 表达式 | 来源 |
|---|---|---|
| `glm-5.4` | `tier("standard", p * 1.19773 + cr * 0.299433 + c * 4.192057)` | basellm（即腾讯 token 计划转售价） |
| `DeepSeek-V4-Pro` | `weekday(...) 高峰/低谷分档` | 人工配置 |
| `kimi-k3` | `tier("standard", p * 3 + cr * 0.3 + cc * 3 + cc1h * 6 + c * 15)` | basellm（官方价） |

`glm-5.4` 现在用的就是转售价。**改之前先确认业务上想按哪个口径收。**

### 问题三：一键修复会覆盖已有的自定义表达式

**现象**

`applyFixTemplate`（`channel-mutate-drawer.tsx:1126`）对**所有未计费模型**写入同一个模板表达式。它对「未计费」的定义是 `configured` 为空，所以不会覆盖已配置的模型。

**但**：如果某个模型之前有配置、被人工清空过，再点一键修复会用模板值填回去，而不是恢复原值。

**根因**

`configured` 为空无法区分「从来没配过」和「配过但被清空」。

**修法**

无需改代码。这是数据模型的信息缺失，改造成本高于收益。用的时候知道这一点即可：**批量修复只对「确实没配过」的模型安全**。

---

## 四、实现约束（改了会出问题）

### 未计费的判据只有 `configured`

判断「模型有没有计费」只能看 `/api/option/model_pricing` 返回的 `configured` 是否为空对象。不要用 `billing_setting.billing_mode` 里有没有这个 key 来判断——内置价格（builtin）也会出现在 `effective` 里，但 `configured` 为空，那种情况客户端依然看得见。

### 深链参数名是 `tab`，值域固定

`section-registry.tsx:113` 只接受这四个值：`models`、`unset-models`、`tool-prices`、`upstream-sync`。传其他值会被忽略（回落到第一个 tab），不会报错——所以写错了很难发现。

### 计费只能写 `billing_setting.*` 两个 option

写入必须走 `PATCH /api/option/model_pricing`，请求体带 `expected_version`（乐观锁）。直接改 `options` 表能写进去，但 `expected_version` 会对不上，下一次通过 UI 保存会冲突。

### `channels.models` 改了要同步 `abilities`

直接改 `channels` 表的 `models` 字段不会更新 `abilities` 路由索引。走管理页面改渠道会自动维护。手工改库后必须补 `abilities` 行，否则路由仍然用旧索引。

---

## 五、环境坑

### 登录有速率限制，别反复试

现象：连续调 `/api/user/login` 会返回 `429 Too Many Requests`，之后即使密码正确也登不上。

原因：`common.CriticalRateLimitNum = 20`，窗口 `CriticalRateLimitDuration = 20 * 60` 秒（`common/constants.go:242`）。

怎么办：等窗口过去（最多 20 分钟）。调试时复用一个 token，不要每次重新登录。

另外连续登录还会触发 `AUTH_SESSION_LIMIT`（`{"code":"AUTH_SESSION_LIMIT","message":"Conflict"}`），同样需要等待。

### 前端改了必须重新构建

现象：改了 `web/src/**` 但页面没变化。

原因：前端产物 `web/dist` 是嵌入到 Go 二进制里的（`main.go` 的 `//go:embed web/dist`）。

怎么办：

```powershell
cd D:\zyq\kj_all_in\new-api\web
./node_modules/.bin/rsbuild.exe build
# 然后重启服务
& "$env:USERPROFILE\Desktop\quick_cmd.exe" svc restart new-api
```

`tsc --noEmit` 通过不代表构建通过，两者用的不是同一套检查。

### 重启用轮询，不要固定睡眠

现象：`Start-Sleep 170` 浪费时间，或者睡不够导致服务还没起来就测试。

怎么办：轮询 `/api/status`：

```powershell
for($i=0;$i -lt 90;$i++){ try { $r=Invoke-WebRequest -Uri http://127.0.0.1:3001/api/status -TimeoutSec 3 -UseBasicParsing; if($r.StatusCode -eq 200){ "ready after $i"; break } } catch { Start-Sleep -Milliseconds 2000 } }
```

实测通常 2~3 次就绪（约 6 秒）。

### 前端页面可能被其他本地应用抢占标签页

现象：导航到 `127.0.0.1:3001` 后页面自己跳到别的应用（例如量化应用、DSH）。

原因：同一浏览器标签被其他本地服务占用。

怎么办：用无痕窗口，或改用 API 验证（`deploy-test/` 下的脚本都是 API 级的）。

---

## 六、已排除的方向

- **从 model-hub 拉价格**：`model-hub`（`127.0.0.1:8817`）的 `/api/trae/pricing` 需要面板口令（默认 `admin`），且返回的是内部档位键（`dfmodel`/`kmodel` 等），不是模型名，且它的目录里最到 GLM-5.2，没有 glm-5.4。不适合作为价格来源。
- **models.dev 覆盖 glm-5.4**：查过 323 个 provider，`glm-5.4` 只出现在 `vivgrid`（1.2/4.2/0.3）和 `tencent-token-plan`（1.19773/4.192057/0.299433），都是转售，没有官方价。
- **让 Trae 渠道返回官方定价**：Trae 的 `get_detail_param` 只返回模型元数据（上下文窗口等），不含价格。

---

## 七、测试方法（隔离，不动生产）

### 用一个未计费模型验证整条链路

```powershell
# 1. 把某模型重置为未计费（等价于 UI 里清空）
#    需要先拿到它的 version，用 /api/option/model_pricing?model=<name>
#    PATCH body: {"changes":[{"model_name":"<name>","expected_version":"<version>","pricing":{},"reset":true}]}

# 2. 打开渠道编辑抽屉，应看到琥珀色警告条
#    http://127.0.0.1:3001/channels → 渠道 15 (trae-ross) → 编辑

# 3. 点警告条上的 "Sync from price sources"
#    应跳到 /system-settings/billing/model-pricing?tab=upstream-sync

# 4. 点「选择价格来源」→ 选「官方定价预设」→ 确认选择
#    差异表里应出现该模型

# 5. 勾选 → 应用同步

# 6. 验证
python deploy-test/check-billing-mode.py
```

### 清理

```powershell
# 探针 token（脚本创建的临时密钥）
python -c "import pymysql; c=pymysql.connect(host='192.168.1.2',user='root',password='root',database='newapiprod',charset='utf8mb4'); cur=c.cursor(); cur.execute(\"DELETE FROM tokens WHERE name LIKE 'probe-%'\"); print(cur.rowcount)"
```

### 现成的脚本

| 脚本 | 用途 |
|---|---|
| `deploy-test/check-billing-mode.py` | 列出哪些模型有计费模式 |
| `deploy-test/list-saved-billing.py` | 列出有保存表达式的模型及名字 |
| `deploy-test/sync-model-pricing.py` | 按 fetch→snapshot→PATCH 流程同步单个模型（**只做精确名匹配**） |
| `deploy-test/probe-root-password.py` | 临时改本地 root 密码以便 UI 测试；用完必须 `restore` |
| `deploy-test/report-open-items.py` | 渠道/分组/账号冷却状态快照 |

---

## 八、部署（改了代码才需要）

| 项 | 值 |
|---|---|
| 构建 | `go build -ldflags "-s -w" -trimpath -o ./build/new-api-linux .` |
| Go 要求 | 1.26.10，`GOTOOLCHAIN=auto`，`GOSUMDB=sum.golang.org` |
| 前端 | `cd web && ./node_modules/.bin/rsbuild.exe build` |
| **上传前** | **必须先停服务**，否则 SFTP 覆盖运行中的二进制会失败 |
| 健康检查 | `GET /api/status` → `data.success == true` |
| 自动化 | `D:\zyq\all-in\go\quick_cmd\ui\局域网测试服务器.yaml`，项目 `New-API测试` |

---

## 九、一句话概括

`/v1/models` 只返回有计费配置的模型，而渠道里能路由的模型不一定有配置——渠道编辑器现在会提示这个缺口并直达「价格来源同步」；剩下的坑是**同步按模型名精确匹配，大小写不同就匹配不上**，以及 **glm-5.4 全网只有转售价、没有官方价**，后者需要业务拍板。
