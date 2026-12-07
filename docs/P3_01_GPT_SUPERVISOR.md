# P3-01 GPT Supervisor 状态

## 1. 实现

- `src/core/supervisor/gpt-supervisor.ts`
- `OpenAiGptProvider`：只能通过 `OPENAI_API_KEY` / `GPT_API_KEY` 访问 OpenAI API；
- `GptSupervisor`：唯一总指挥角色，接口包含 plan/review；
- GPT 调用统一经过 `BudgetManager`（provider=`openai`，purpose=`gpt-supervisor-*`）；
- `/api/gpt/status` 返回真实配置状态；
- Dashboard 增加“三 AI 指挥台”。

## 2. 当前状态

当前 Windows 用户环境变量：

```text
OPENAI_API_KEY = 不存在
```

因此：

```text
configured = false
available = false
authenticated = false
role = commander
```

这是真实状态。

不会：

- 把 ChatGPT/Codex CLI 登录状态当作 GPT API；
- 把 scripted 当作 GPT 总指挥；
- 伪造 GPT 在线；
- 在 GPT 不可用时启动三方协作验收。

## 3. API

```text
GET /api/gpt/status
```

返回：

```json
{
  "status": {
    "configured": false,
    "available": false,
    "authenticated": false,
    "reason": "未配置 OPENAI_API_KEY / GPT_API_KEY；GPT 总指挥 Blocked",
    "role": "commander",
    "executorModels": ["deepseek", "codex"]
  }
}
```

## 4. 测试

- 无 Key：必须 unavailable/Blocked，plan 抛错；
- 有 Key（fake fetch）：plan/review JSON；
- BudgetManager：openai usage 真实写入，unknown 不伪造。

## 5. 阻塞

GPT 总指挥真实运行、GPT 最终批准、三 AI 完整协作测试，全部 Blocked。
只有配置真实 OpenAI API Key 后，才能进入三 AI 验收。
