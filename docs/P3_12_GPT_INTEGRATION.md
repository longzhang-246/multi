# P3-12 GPT 接入实施报告

## 基线

```text
HEAD = 21af19b
branch = p3-12-gpt
```

## 真实环境

```text
OPENAI_API_KEY User = true
OPENAI_BASE_URL = https://api.openai.com/v1
OPENAI_MODEL = gpt-6.2-sol
Qwen Commander = qwen
```

## 根因修复

真实预检先遇到：

1. `max_tokens` 不支持；
2. `temperature=0` 不支持。

修复：

- 对 `gpt-6/gpt-5/o*` 使用 `max_completion_tokens`；
- 对这类模型省略 temperature；
- 可显式覆盖 `OPENAI_TOKEN_LIMIT_PARAM` / `OPENAI_TEMPERATURE`。

## 已完成

### P3-12-01 真实预检

```text
chatOk = true
model = gpt-6.2-sol
inputTokens = 42
outputTokens = 18
usageStatus = actual
costUsd = null
```

### P3-12-02 GPT Developer

直接 Provider 真实任务：

```text
新增 greetFormal
inputTokens = 175
outputTokens = 90
file changed = true
```

说明：这是 Provider 级真实开发验证，不等同于完整 Orchestrator 三模型验收。

### P3-12-03 GPT Reviewer

真实不安全 diff：

```text
approved = false
severity = High
issueType = security
hardcoded password detected
inputTokens = 180
outputTokens = 235
```

### P3-12-06 ModelRegistry / Dashboard

- OpenAI 注册为真实 Provider；
- roles 全角色（通过 JSON 文件协议）；
- `/api/models` OpenAI Online、quota ok、authenticated true；
- Dashboard 模型卡片显示 GPT Token；
- costStatus unknown，不伪造费用；
- Qwen 仍是 Commander。

## 未完成

- P3-12-04 三模型交叉审查：未运行；
- P3-12-05 GPT 跨模型接管：未运行；
- P3-12-07 三模型并行：未运行；
- 完整 Orchestrator GPT Developer End-to-End：未运行；
- GPT Final Reviewer 真实整链：未运行（GptReviewer 代码与真实 Reviewer 已通过）。

## 预算

```text
dailyCostUsd = 5
dailyCalls = 100
```

真实 GPT 调用：

- preflight：42/18；
- developer：175/90；
- reviewer：180/235；
- costUsd = unknown（未核定官方价格）。
