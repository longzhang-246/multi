# P3-08-01 持久化 RunQueue 与连续模式

## 实现

- `src/core/run-queue.ts`
- `OrchestrationService.create({defer:true})`：只入队，不启动；
- `OrchestrationService.start(runId)`；
- `activeCount()`；
- RunQueue：
  - queued 持久化在 Store.orchestratorRuns；
  - priority；
  - maxConcurrent；
  - 自动领取 Ready/queued；
  - startContinuous(interval)；
  - stop；
  - status。

## API

```text
POST /api/orchestrator/runs { queue:true, priority }
GET  /api/queue
POST /api/queue/tick
```

连续模式由环境变量开启：

```text
MDC_RUN_QUEUE_CONTINUOUS=1
MDC_QUEUE_INTERVAL_MS=5000
MDC_QUEUE_CONCURRENCY=2
```

## 测试

`tests/run-queue.test.ts`：

- 持久化 queued；
- 优先级；
- maxConcurrent；
- 连续模式停止。

## 限制

- 尚未做数小时 soak test；
- 预算耗尽自动暂停队列尚未接入 RunQueue（BudgetManager 已支持 run/model 预算，但队列未调用 canStart 预算钩子）；
- 人工审批模式尚未与队列绑定。
