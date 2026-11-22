# P3-14-06-C1-2B 四模型真实执行与成本闭环

## 状态

**PARTIAL**

已完成：
- GPT Adapter 本地 HTTP 端到端（真实 adapter，假 HTTP 服务）；
- DeepSeek→Qwen 路由从真实 DeepSeek 初始 Provider 切换；
- Reviewer 候选增加 CostPolicy 预算过滤；
- 路由 model/fromModel/toModel 持久化；
- Usage provider/model/totalTokens/orchestrationId；
- 模型路由历史 API 与 Dashboard。

未完成：
- DeepSeek/Qwen 新增 AgentRuntime 端到端（现有 adapter 测试覆盖请求/usage）；
- Codex 进程接口端到端；
- Planner 预算检查；
- 生产失败 fallback（switchModel 执行接入、最大次数、失败分类）；
- Usage requestId/attemptId 幂等键。

## 实际调用图

```text
Plan(aiPlanner) ── 未经过 CostPolicy
Developer/Fixer
  → assignModelProviders → CostPolicy.chooseModel
  → updateTask(provider, model)
  → AgentRuntime → createProvider(task.provider)
  → provider.run → reportUsage/result.usage
  → BudgetManager.record
Reviewer
  → reviewerForTask → registry candidates → CostPolicy.canCall 过滤
  → reviewer.run（预算检查在调用前）
```

## 四模型覆盖

| 模型 | Adapter 本地测试 | 外部 API |
| --- | --- | --- |
| DeepSeek | 已有 adapter 测试 PASS | NOT_RUN |
| GPT/OpenAI | 新增本地 e2e PASS | NOT_RUN |
| Codex | NOT_RUN | NOT_RUN |
| Qwen | 已有 adapter 测试 PASS | NOT_RUN |

## 切换证据

集成测试初始 Provider 改为 `deepseek`：

```text
usage deepseek 预算耗尽
task.provider deepseek + model deepseek-chat
→ 实际选择 qwen / qwen-max
switched = true
fromProvider = deepseek
fromModel = deepseek-chat
toProvider = qwen
toModel = qwen-max
```

`model_routed` 持久化，重新加载 Store 可读。

## Usage

`ProviderUsage` / BudgetManager：

```text
provider, model, inputTokens, outputTokens, totalTokens,
runId, orchestrationId, taskId, agentId, purpose,
usageStatus, createdAt
```

未知 usage 仍写 `unknown`，不写 0 成本。  
未增加 requestId/attemptId，重复计费幂等仍未完成。

## 测试

GPT adapter：

```text
provider-openai-e2e.test.js
# tests 1
# pass 1
```

路由集成：

```text
cost-routing-integration.test.js
# tests 4
# pass 4
```

串行全量：

```text
# tests 190
# pass 190
# fail 0
```

默认并行：

```text
# tests 190
# pass 189
# fail 1
```

唯一失败仍是冻结中的 Orchestrator create 超时（约 2177ms），与本功能无关。

## 文件

- `src/core/providers/openai.ts`（fetchImpl 注入）
- `src/core/orchestrator.ts`（Reviewer 预算过滤、model 写入）
- `src/core/agent-runtime.ts`
- `src/core/budget-manager.ts`
- `src/core/types.ts`
- `src/server.ts`
- `dashboard/app.js` / `index.html`
- `tests/provider-openai-e2e.test.ts`
- `tests/cost-routing-integration.test.ts`
- `docs/evidence/c1-2b-serial.txt`
- `docs/evidence/c1-2b-default.txt`

## 未完成

- Codex 进程接口端到端；
- Planner 预算检查；
- 生产 fallback 执行接入与最大切换次数；
- Usage requestId/attemptId 幂等；
- 外部厂商 API 验证；
- C1 不能申请最终验收。
