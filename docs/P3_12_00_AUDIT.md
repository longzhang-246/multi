# P3-12-00 GPT 接入审计

## 基线

```text
HEAD = 21af19b
branch = main
```

## 真实环境

```text
OPENAI_API_KEY User = true
OPENAI_BASE_URL User = https://api.openai.com/v1
OPENAI_MODEL User = gpt-6.2-sol
GPT_API_KEY User = false
```

## 真实预检

修复参数兼容后，真实 chat 请求成功：

```text
model = gpt-6.2-sol
chatOk = true
responseValidJson = true
inputTokens = 42
outputTokens = 18
usageStatus = actual
costUsd = null（未核定官方价格，不伪造）
```

## 已有接口

- `OpenAiGptProvider`：
  - `/chat/completions`
  - JSON response
  - `/models` 真实连接检查
  - token usage
  - `max_completion_tokens` / `temperature` 按模型兼容
- `GptSupervisor`：
  - plan/review（当前 Commander 候选，不接管 Qwen）
- `ModelRegistry` openai：
  - 当前仅 planner/reviewer/integrator
- `/api/gpt/status`
- OpenAI Provider **没有**实现 `Provider` 接口，因此此前不能作为 Developer。

## 模型参数根因

- `gpt-6.2-sol` 不接受 `max_tokens` → 使用 `max_completion_tokens`；
- 不接受 `temperature=0` → 省略温度或使用默认 1。

## 接入边界

- Qwen 仍是唯一总指挥；
- GPT 不接管 Commander；
- GPT 可以是 Developer / Reviewer / Final Reviewer / 接管执行候选；
- DeepSeek/Qwen 配置不变；
- Legacy 回滚保留；
- 真实 GPT 调用必须有 budget 上限；
- 未成功真实请求前不标 Online。

## 分阶段

1. GPT Provider + 真实预检（已通过）；
2. GPT Developer；
3. GPT Reviewer；
4. 三模型交叉审查；
5. GPT 接管；
6. Dashboard 三模型指标；
7. 三模型并行验收。

本阶段先完成 Provider/Reviewer 接入与真实最小验证；未完成部分明确标注。
