# P3-11-02-R2 DeepSeek Tool Input JSON 专项审计

审计时间：2026-11-21
分支：`p3-11-02-r2`
基线：`6db3171`

## 1. 报告的错误

用户提供：

```text
DeepSeek Messages stream: tool input is invalid JSON
MALFORMED_RESPONSE
```

当前没有拿到：

- 完整错误堆栈；
- 原始 API HTTP 响应；
- 原始 SSE/stream events；
- 失败 Agent/Run/Task；
- 实际 tool name 和 arguments；
- 触发命令。

## 2. 代码审计结果

搜索全项目（排除 node_modules/dist/runs）的：

```text
Messages stream
tool input is invalid JSON
MALFORMED_RESPONSE
tool_calls
arguments delta
stream: true
```

结果：

- 没有 `Messages stream` 字符串；
- 没有 `MALFORMED_RESPONSE` 字符串；
- DeepSeek Provider 是 `POST /chat/completions`，非流式，普通 JSON；
- DeepSeek Provider 不使用 native `tool_calls`；
- Qwen Provider 有 tool_calls，但那是 Qwen，不是 DeepSeek；
- 当前 DeepSeek 的失败文案是：
  - `DeepSeek 返回非 JSON 响应`
  - `模型输出不是合法 JSON 文件编辑协议`
  - 没有 `Messages stream: tool input is invalid JSON`。

结论：

**该错误不可能由当前仓库的 DeepSeekProvider 产生。**

它更可能来自：

1. 另一个 DeepSeek/Anthropic Messages 兼容客户端；
2. 当前项目之外的工具（CLI/SDK/包装器）；
3. 另一个未提交或未合并的分支；
4. 外部运行的 Agent 进程。

## 3. 为什么不能直接改

在没有真实调用路径和原始事件的情况下：

- 不知道 chunk 边界；
- 不知道 tool_calls 的 index/id 结构；
- 不知道 finish_reason；
- 不知道是否真的是 SSE；
- 无法验证“只在完整后解析”；
- 无法保存真实原始响应；
- 无法进行真实回归。

如果在不存在的路径上写一个“修复”，会把未验证代码冒充为问题修复，违反本阶段验收原则。

## 4. 必须先取得的最小证据

请提供以下之一：

1. 产生错误的完整命令；
2. 完整 stderr/堆栈；
3. 原始 DeepSeek response 或 SSE chunk；
4. 失败时的 Agent/Run ID；
5. Provider base URL 与协议（OpenAI-compatible 还是 Messages）。

取得后将按以下顺序整改：

- `StreamingToolCallAssembler`（按 index/id 累积）；
- 只有完整 arguments 才 JSON.parse；
- 多 tool_calls 隔离；
- 转义/换行/反斜杠保留；
- finish_reason 后才执行；
- 有限重试（最多 1 次），失败 Blocked；
- 独立 Run 证据目录；
- 原始 SSE/arguments/parse/stack/usage/diff/tests/findings 全保存；
- 真实双模型验收，不降低 Final Reviewer 规则。

## 5. 当前状态

```text
P3-11-02-R2 = BLOCKED（缺少可复现路径与原始错误证据）
```

未修改 DeepSeek Provider、Final Reviewer、ReviewGate 或 Orchestrator。
