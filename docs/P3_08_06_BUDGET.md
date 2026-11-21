# P3-08-06 预算与资源

## 实现

`BudgetManager` 增加可选：

- maxRunCalls / maxRunCostUsd；
- maxModelCalls / maxModelCostUsd；
- warningPercent；
- preflightRun；
- preflightModel；
- usageForRun / usageForModel；
- warnings。

已有：

- 每日 calls/cost；
- 单任务 calls/cost；
- max repair cycles；
- actual/unknown。

AgentRuntime 执行前调用 `preflightRun(runId)`。

环境：

```text
MDC_RUN_CALLS
MDC_RUN_COST_USD
MDC_MODEL_CALLS
MDC_MODEL_COST_USD
MDC_BUDGET_WARNING_PERCENT
```

## 测试

`tests/budget-manager.test.ts`：

- Run calls 超限；
- Model calls 超限；
- 预算预警；
- unknown 不计费用。

## 限制

- 队列层尚未根据预算自动暂停；
- Provider 不返回 cost 时 cost 为 unknown，不伪造；
- 真实预算耗尽未刻意打爆付费 API。
