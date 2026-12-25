# Trae 上游：两条通道与模型代际（实测）

本文件记录 2026-11-30 的实测结论。结论都来自对真实账号的直接请求，不是推断。

## 结论先行

Trae 有**两条互斥的对话通道**，各认自己的模型名：

| 通道 | 端点 | 认的模型 | 我们的插件 |
|---|---|---|---|
| IDE 通道 | `POST /api/ide/v1/llm_raw_chat` | 4 个上代模型 | 当前在用 |
| SOLO 通道 | `POST /api/agent/v3/llm_utils_chat` | `get_detail_param` 下发的全部 config（实测 54 个） | 未接入 |

老模型发到 SOLO 通道 → `4001 param is invalid`；新模型发到 IDE 通道 → `4023 the model is unknown`。
所以「拿不到最新模型」不是模型白名单问题，是**走错了通道**。

## 模型列表：用 get_detail_param，不是 model_list

```
POST https://trae-api-cn.mchost.guru/api/ide/v1/get_detail_param
```

请求体（缺一个字段就 400，必须整份发）：

```json
{
  "function": "solo_work_lite",
  "config_names": null,
  "need_prompt": false,
  "current_config_info": null,
  "poly_prompt": true,
  "mode_type": null,
  "agent_type": null
}
```

响应解析 `config_info_list[]`：`config_name` 是请求时要用的模型 ID，`display_config.display_name` 是展示名。

对照 `/api/ide/v1/model_list`（`{"type":"chat"}`）只返回 4 个：`seed_m8`、`Doubao_1_5_thinking_pro`、`deepseek-V3`、`deepseek-V3-0324`。

实测 `get_detail_param` 返回 54 个 config，含 `deepseek-v4.1-flash`、`glm-5.4`、`glm-5.3-flash`、`kimi-k3.1-pro`、`qwen4-max`、`minimax-m3`、`step-5-preview` 等。
其中若干是内部用途、不应作为对话模型暴露：`computer_use_subagent`、`browser_use_subagent`、`custom_model_*`、`sagitta`、`aquila`、`custom_model_placeholder`。

## 版本头决定模型可见性与可用性

上游按版本号控制模型。实测必须同时带：

```
X-Ide-Version: 0.1.52
X-Ide-Version-Code: 20260811
X-App-Version-Code: 20260811
X-Ide-Version-Type: stable
X-App-Version: default
Request-Traffic-Type: prod
User-Agent: Trae/0.1.52
```

我们插件原来只带 `x-ide-version-code: 20260212`（日期编码、且没有 `X-Ide-Version`），这就是只看到上代模型的原因之一。

SOLO 通道鉴权还需：`Authorization: Cloud-IDE-JWT <token>`、`X-Cloudide-Token: <token>`、`X-Ide-Token: <token>`、`X-Uid`、`X-Machine-Id`、`X-Device-Id`。
签到/积分走 `api.trae.cn`，头只需 `Authorization` + `X-User-Region: CN` + `X-Device-Id`。

## SOLO 通道请求体

```json
{
  "function": "solo_work_lite",
  "stream": true,
  "config_name": "<模型 ID>",
  "model": "<模型 ID>",
  "messages": [{"role": "user", "content": [{"type": "text", "text": "..."}]}],
  "parameters": {"max_tokens": 16}
}
```

`content` 必须是 parts 数组，传字符串是 400。

## SOLO 通道 SSE 事件

```
event:metadata        {"session_id":...,"prompt_completion_id":0}
event:timing_cost     {"name":"llm_raw_chat_v2","provider_model_name":"ep-..."}
event:output          {"response":"<内容增量>","reasoning_content":"<思考增量>","tool_calls":null|...}
event:extra_info      含完整 reasoning_content
event:token_usage     {"prompt_tokens":21,"completion_tokens":142,"total_tokens":163,"reasoning_tokens":135}
event:done            {"finish_reason":"stop"}
event:error           {"code":4001|4008|4023|...,"message":"..."}
```

和 IDE 通道的 `choices[].delta` 形态完全不同，流式转换要按这套事件重写。

## 实测记录

| 模型 | 通道 | 结果 |
|---|---|---|
| `deepseek-v4.1-flash` | SOLO | 200，流式 `event:output` 正常，先 reasoning 后内容 |
| `glm-5.3-flash` | SOLO | 200，正常 |
| `deepseek-v4.1-flash` | IDE | 200 + `4023 model is unknown` |
| `deepseek-V3` | IDE | 200，正常（现网用法） |
| `deepseek-V3` / `deepseek-V3-0324` / `seed_m8` | SOLO | 200 + `4001 param is invalid` |

## 额度口径（引用外部实测，未在本仓库复现）

SOLO 通道消耗 `ide_credits`，TRAE Work 消耗 `work_credits`。对话流的 `event:notify_usage` 里有 `cn_credits_remain_info.ide_credits`。
`/trae/api/v2/pay/ide_user_ent_usage` 聚合的是 entitlement 包（含 work 包），**它显示的余额不等于 SOLO 通道可用额度**——切换通道前需要核实这一点，否则账号页的积分会误导人。

## 工具调用：历史必须用原生 function_call

这是本项目踩过的最贵的一个坑，写在这里免得再踩。

### 上游的线上格式

工具定义放请求体 `tools`，每个工具的 `function.parameters` 必须是 **JSON 字符串**，传对象直接 400：

```json
"tools": [{"type": "function", "function": {"name": "run_shell", "parameters": "{\"type\":\"object\",...}"}}]
```

历史里的工具调用必须是上游自己的 protobuf 形状，字段名是 **`function_call`**，不是 OpenAI 的 `function`：

```json
{
  "role": "assistant",
  "content": [],
  "tool_calls": [{
    "index": 0,
    "id": "call_1",
    "type": "function",
    "function_call": {"name": "run_shell", "arguments": "{\"command\":\"ls\"}"}
  }]
}
```

用 `function` 字段会报：

```
*idecopilot.ToolCall read field 4 'FunctionCall' error: required field Name is not set
```

`name` 是必填的：没有名字的 tool_call 不能发给上游。

工具结果用 `role: "tool"` + `tool_call_id`，`content` 是 parts 数组：

```json
{"role": "tool", "tool_call_id": "call_1", "content": [{"type": "text", "text": "a.txt\nb.txt"}]}
```

### 实测：四种历史形态模型都能理解

喂入一次已完成的工具调用及其结果，再问一个只有结果才能回答的问题：

| 历史形态 | 模型回答 |
|---|---|
| `function_call` + `role: tool` | 3 files, second is banana.txt ✓ |
| `function_call` + `role: tool`（带 name） | 同上 ✓ |
| `function_call` + 结果包装成 user | 同上 ✓ |
| 结果与提问合并成一条 user | 同上 ✓ |
| 对照组：不给历史 | 无内容（不知道结果） ✓ |

结论：**不需要把历史拍平成文本**。

### 不要拍平历史（原实现的错误）

早期实现照 `trae_proxy.py` 的 `structured=False` 路径，把历史工具调用写成文本标记：

```js
// 错误做法
text = text + "\n\n" + "[assistant 请求调用工具]" + "\n" + JSON.stringify(calls)
flat.push({role: "user", content: "[工具结果 (name)]\n" + body})
```

后果：**每一轮请求都把这个格式塞进 messages，模型看到就照着模仿**，于是把工具调用当正文吐出来。表现为客户端收到一大段 `[assistant 请求调用工具] <{...}></antml>` 文本，而不是可执行的工具调用。

这个坑的特征是「修了还复发」：只修响应侧（把文本转回 tool_calls）不够，因为下一轮历史又写回文本，模型继续学。必须从历史序列化改起。

### 现在的实现

`plugins/tasks/trae/plugin.js` 的 `flattenMessages`：

- assistant 的 `tool_calls` → 原样保留，转成 `function_call` 形状；
- `role: tool` → 保留角色和 `tool_call_id`；
- `name` 为空的调用丢弃（上游会报错），退化成普通 assistant 消息；
- 缺 `tool_call_id` 的结果退化成普通 user 内容，不注入任何标记文本。

响应侧仍保留泄漏还原（`restoreLeakedToolCalls`）作为兜底，但主路径已经不会教模型输出那种格式了。

### 验证方法

真实上游一次调用：历史带 `function_call` + `role: tool` 结果，问「有几个文件、第二个是什么」——模型应回答 `There are 3 files, and the second one is banana.txt.`，且正文里不含 `[assistant 请求调用工具]` 或 `FunctionCallBegin`。

`deploy-test/probe-tool-history2.py` 是这份实测的脚本。

## 错误码

| code | 含义 | 处理 |
|---|---|---|
| 1001 | 认证失败 | 重新登录 |
| 1005 | plan 权益不足 | 长冷却 |
| 4001 | 参数无效（模型/版本不匹配） | 换通道或升版本 |
| 4008 | 配额超限（ide_credits 耗尽） | 等重置/签到 |
| 4011 | 频率超限 | 等窗口 |
| 4023 | 模型未知（通道与模型代际不匹配） | 换通道 |
| 9074 | 签到人数过多 | 稍后重试 |

## 来源

- 本仓库实测：模型列表 54 个、两条通道互斥、版本头要求、SOLO SSE 事件序列。
- 外部调研对照：`github.com/connectedGraph/trae2api-web`（`docs/RESEARCH.md`、`internal/upstream/{constants,headers,payload,solosse}.go`）。它的 `get_detail_param` 请求体与版本常量即上文所列；`laojichao/trae-local-api` 的模型列表是硬编码静态表，不含动态下发。
