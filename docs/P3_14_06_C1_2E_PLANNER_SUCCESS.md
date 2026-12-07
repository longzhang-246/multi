# P3-14-06-C1-2E Planner 正常执行与 Usage 归属

## 状态

**REAL_PASS（Planner 子任务）**

本轮完成 Planner 正常成功链路，不改 Codex/Fallback。

## 链路

```text
AutonomousOrchestrator.run()
  → CostPolicy.canCall(deepseek / deepseek-chat)
  → BudgetManager.preflightCall
  → DeepSeekPlanner.plan()
  → DeepSeekPlanningClient POST /chat/completions（本地 fetch mock）
  → 返回 DevelopmentPlan
  → Orchestrator 继续 materialize/调度
  → BudgetManager.record({ purpose:'ai-planner' })
  → StateStore usage 持久化
  → CostPolicy.report()
```

## Planner 正常执行测试

`tests/cost-planner-success.test.ts`：

- 真实 `AutonomousOrchestrator.run()`；
- 真实 `DeepSeekPlanner` + `DeepSeekPlanningClient`；
- 本地 fetch mock 收到 `POST .../chat/completions`；
- 请求体包含 goal；
- 返回 1 个任务的有效计划；
- Orchestrator 继续执行（任务最终因 scripted 无 payload 失败，但 Planner 链路已完成）；
- Planner 请求次数 = 1。

## Usage 归属

记录：

```text
provider = deepseek
model = deepseek-chat
inputTokens = 20
outputTokens = 10
totalTokens = 30
runId = report.id
orchestrationId = report.id
requestId = <report.id>:planner
attemptId = <report.id>:planner:1
purpose = ai-planner
usageStatus = actual
costUsd = undefined
```

未伪造成本；未知成本保持 undefined。

## 重启与成本报告

- 重新加载 StateStore 后 Planner Usage 仍存在；
- requestId/attemptId 保持；
- `CostPolicy.report()`：
  - provider deepseek calls=1；
  - unknownCalls=1；
  - knownCostUsd=0。

## 预算阻断

保留上一阶段测试：

- 预算不足时 Planner 不被调用；
- 报告 `Planner budget blocked`；
- 不产生 Planner Usage。

## 手动指定

Planner Provider/Model 来自 `options.aiPlanner`，本轮未做自动切换；测试验证实际调用 deepseek/deepseek-chat 与指定一致。

## 测试

专项：

```text
cost-planner-success.test.js  1/1 PASS
cost-planner-integration.test.js 1/1 PASS
```

串行全量：

```text
# tests 193
# pass 193
# fail 0
```

默认并行：

```text
# tests 193
# pass 192
# fail 1
```

唯一失败仍是冻结中的 Orchestrator create 超时（约 2107ms）。

## 文件

- `src/core/orchestrator.ts`：Planner Usage requestId/attemptId/orchestrationId。
- `tests/cost-planner-success.test.ts`
- `docs/evidence/c1-2e-serial.txt`
- `docs/evidence/c1-2e-default.txt`

未修改 Store/AuditContext/Lease/ProjectLog/R26 或默认并发配置。

## 未完成

- Codex CLI 进程 e2e；
- 生产 Fallback；
- 外部 DeepSeek API（本次为本地 HTTP mock，不是厂商 API）；
- Planner 自动路由/手动锁定独立专项；
- C1 仍因 Codex/Fallback 为 PARTIAL。
