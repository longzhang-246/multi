# P3-14-06-C1-2 四模型执行闭环与成本归属

## 状态

**PARTIAL**

已补齐：
- Orchestrator 自动路由写入实际 `model`；
- Provider 切换记录包含 from/to Provider 与 from/to Model；
- Usage 增加 totalTokens、orchestrationId；
- Usage 账本归属实际模型；
- 模型路由历史 API 与 Dashboard；
- 预算耗尽/全部耗尽/锁定/重启查询测试。

未完成：
- 真实 DeepSeek/GPT/Codex/Qwen 外部 API 调用；
- AgentRuntime 通过真实 Provider 发出请求并回写 usage 的端到端测试；
- Planner/Reviewer/Fixer 全部调用路径统一经过 CostPolicy；
- 执行失败后的生产 fallback 流程（目前只有候选预算选择）。

## 调用图

```text
Orchestrator.assignModelProviders
  → CostPolicy.chooseModel
  → updateTask(provider, model)
  → model_routed 持久化事件
  → Scheduler/AgentRuntime
      → task.provider / task.model
      → createProvider(task.provider)
      → provider.run(context)
      → reportUsage / providerResult.usage
      → BudgetManager.record
      → ProviderUsage(provider, model, totalTokens, orchestrationId, ...)
```

Planner/Reviewer/Fixer：
- Planner 使用 aiPlanner，不经过 assignModelProviders；
- Reviewer 通过 reviewerForTask 从 ModelRegistry 选择，不经过 CostPolicy；
- Fixer 通过 assignModelProviders(role=fixer) 进入 CostPolicy，但 fixerProvider 显式指定时保持原 Provider。

因此 CostPolicy 尚未覆盖全部模型调用路径。

## 四模型

策略/Registry/ProviderKind 覆盖 DeepSeek、OpenAI(GPT)、Codex、Qwen。  
外部 API 调用为 NOT_RUN，无可用 Key/额度；未伪造通过。

## 实际切换证据

集成测试：

- DeepSeek 预算耗尽 → 任务 provider = qwen、model = qwen-max；
- 路由记录 switched=true、fromProvider、toProvider、fromModel、toModel、priceImpact；
- `model_routed` 写入 events.jsonl；
- 重新加载 StateStore 后仍能读取；
- 全部模型耗尽 → 任务 Blocked，不写成功路由；
- providerLocked → 不切换；
- Usage 账本断言 provider/model/totalTokens/runId/orchestrationId/agentId，且同 ID 只一条。

## API / Dashboard

```text
GET /api/model-routes
```

Dashboard 新增 Model Routing History 面板，读取持久化 model_routed 事件。

## 测试

专项：

```text
cost-routing-integration.test.js
# tests 4
# pass 4
# fail 0
```

全量：

```text
串行：# tests 189 / pass 189 / fail 0
默认：# tests 189 / pass 189 / fail 0
```

默认并行本次通过，但冻结中的 create 超时仍为 ROOT_CAUSE_PARTIAL。

## 修改文件

- `src/core/orchestrator.ts`
- `src/core/agent-runtime.ts`
- `src/core/budget-manager.ts`
- `src/core/types.ts`
- `src/server.ts`
- `dashboard/app.js`
- `dashboard/index.html`
- `tests/cost-routing-integration.test.ts`
- `docs/evidence/cost-execution-serial.txt`
- `docs/evidence/cost-execution-default.txt`

## Git

```text
branch = p3-14-06-c1-2-execution-closure
HEAD = 待提交
main = db227ca
```
