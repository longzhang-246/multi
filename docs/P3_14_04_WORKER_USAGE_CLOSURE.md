
# P3-14-04 Worker Usage 归属

## 完成

- `ProviderUsage.workerId`；
- `BudgetManager.ModelCallRecord.workerId`；
- Worker IPC `task.usage` 记录：
  - workerId；
  - requestId；
  - attemptId；
  - orchestrationId；
  - provider/model。
- 复用 BudgetManager 持久化幂等去重。

## 验证

- cost-routing-integration：5/5 PASS；
- worker-supervisor / worker-ipc-auto：PASS；
- 串行全量：197/197 PASS。

## 未完成

- Worker API（列表/详情/控制/日志/结果）；
- Worker 持久化注册表与重启查询；
- Worker Dashboard；
- CPU/RSS；
- 多 Worker 并行。
