# P3-14-06-C1 成本策略接入 Orchestrator

## 状态

**PARTIAL**

已把 CostPolicy 接入 Orchestrator 的实际 `assignModelProviders()` 路由点，并完成预算驱动的 Provider 切换、Blocked、锁定保护与持久化事件。  
尚未用真实外部四家 Provider API 完成端到端调用验证（无可用 Key/额度），因此不能标 REAL_PASS。

## 实际调用图

```text
AutonomousOrchestrator.assignModelProviders(tasks, state, 'developer'|'fixer')
  → CostPolicy.chooseModel(registry, {...}, store.state.usage)
      → ModelRegistry.candidates(role)
      → 预算过滤（CostPolicy.report）
      → 能力/成功率/价格评分
  → store.updateTask(task.id, { provider })
  → state.modelRoutes.push(route)
  → store.appendEvent('model_routed', { data: route })
  → AgentRuntime 后续读取 task.provider
  → 实际 Provider 调用与 usage 记录
```

`providerLocked` 与 `fixerProvider` 在进入成本选择前直接保留原 Provider，不切换。

## 已实现

- 自动路由使用 `CostPolicy.chooseModel`；
- 预算不足时候选被过滤；
- 所有候选不可用/预算耗尽：任务置为 `Blocked`，记录 `cost routing blocked`；
- 自动切换写入 `switched`、`fromProvider`、`toProvider`、`priceImpact`、`warnings`；
- `model_routed` 事件持久化到 events.jsonl，可通过 `GET /api/model-routes` 重启后查询；
- 未知价格不会被当作免费：CostPolicy 评分扣分，`estimateCost` 返回 undefined；
- 手动/锁定 Provider 不切换。

## 新增 API

```text
GET /api/model-routes
```

读取持久化 `model_routed` 事件，供 Dashboard/审计使用。

## 测试

新增 `tests/cost-routing-integration.test.ts`：3/3 PASS

1. DeepSeek 预算耗尽 → 自动选择 Qwen，任务 Provider 改变，route 持久化，重新加载 Store 仍可读取；
2. DeepSeek + Qwen 均耗尽 → 任务 Blocked，不写成功路由；
3. providerLocked → 保持原 Provider。

全量：

```text
串行：# tests 188 / pass 188 / fail 0
默认：# tests 188 / pass 188 / fail 0
```

默认并行本次通过，但已冻结的 create 超时问题仍为 ROOT_CAUSE_PARTIAL。

## 未完成

- 真实外部 DeepSeek/GPT/Codex/Qwen 四家 API 的端到端调用与 usage 归属；
- Planner/Reviewer/Fixer 各调用路径是否全部经过 CostPolicy（目前只接入 developer/fixer 的 assignModelProviders）；
- fallback 策略目前是“自动选择预算可用候选”，尚未对首选模型失败做显式 switchModel 流程；
- Dashboard 自动路由记录展示未完成（API 已有）。

## 文件

- `src/core/orchestrator.ts`
- `src/server.ts`
- `tests/cost-routing-integration.test.ts`
- `docs/evidence/cost-runtime-serial.txt`
- `docs/evidence/cost-runtime-default.txt`

未修改 AuditContext、Lease、ProjectLog 或 R26 诊断分支。
