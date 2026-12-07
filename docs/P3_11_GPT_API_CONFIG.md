# P3-11 GPT API 配置与真实连接审计

## 1. Key 与变量

只做存在性检查，没有输出 Key。

```text
User OPENAI_API_KEY = true
Process OPENAI_API_KEY（重启前） = false
User GPT_API_KEY = false
User OPENAI_BASE_URL = false
User OPENAI_MODEL = 未设置
```

项目实际变量：

- `OPENAI_API_KEY` 主变量；
- `GPT_API_KEY` 作为兼容 fallback；
- `OPENAI_BASE_URL` 可选，默认 `https://api.openai.com/v1`；
- `OPENAI_MODEL` 可选，默认 `gpt-4o-mini`；
- `OPENAI_MAX_OUTPUT_TOKENS` 可选，默认 256。

Key 已存在，但当前用户级 Key 不是可调用模型的完整权限 Key。

## 2. 现有接口

- `src/core/supervisor/gpt-supervisor.ts`
  - `OpenAiGptProvider`
  - `GptSupervisor`
  - `GptHealth`
- `/api/gpt/status`
- ModelRegistry OpenAI 能力：
  - planner / reviewer / integrator
  - 不冒充 Developer
- Qwen Commander 仍为默认，未修改。

## 3. 真实请求结果

### GET /models

```text
HTTP 403
Missing scopes: api.model.read
```

### chat/completions

```text
HTTP 401
Missing scopes: model.request
```

这不是余额不足，而是 Key scope/项目角色不足。

因此：

```text
configured = true
authenticated = false
available = false
status = Blocked
quota = unknown
```

没有记录任何 token usage，也没有伪造费用。

证据：

- `docs/evidence/gpt-minimal-preflight.json`
- `docs/evidence/gpt-connection-status.json`

## 4. Supervisor

已安全停止旧进程并启动新进程，加载了 User 级 `OPENAI_API_KEY`。

- Qwen Commander：仍为 qwen；
- DeepSeek：Online；
- Qwen：Online；
- OpenAI：Blocked；
- Codex：quota unknown。

`/api/models` 显示 OpenAI `Blocked / quota unknown`，没有标记 Online。

## 5. 预算保护

- `config/budget.json`：dailyCostUsd = 5，dailyCalls = 100；
- 预检脚本只做一次 chat 请求，不循环；
- OpenAI 当前 quota unknown，ModelRegistry 不自动选择；
- GPT 不参与自动 Run；
- 没有真实 token/cost 可记录时保持 unknown。

5 美元余额需要更严格的 Key 权限修复后再做一次最小请求；在此之前不允许模拟成功。

## 6. 需要用户操作

请在 OpenAI 控制台创建/更换一个具备以下权限的 API Key：

- `model.request`
- `api.model.read`

并确认 Key 所属 Project/Organization 至少具备可调用模型的 Member/Owner 权限。

然后配置到 Windows **User** 环境变量：

```text
OPENAI_API_KEY=<新 Key>
```

不要写入仓库或聊天。配置后重启 Supervisor，再运行：

```text
node scripts/openai-preflight.js
```

当前 Phase 状态：**BLOCKED（Key scope）**，不是真实 GPT 连接成功。
