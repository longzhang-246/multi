# P3-09-04 预算耗尽自动暂停 RunQueue

## 实现

- BudgetManager：
  - run 预算；
  - model 预算；
  - 每日/任务；
  - warnings；
  - `canStartNewRun()`。
- Server RunQueue：
  - `canStart` 调用 BudgetManager；
  - 达到 hard limit 时不启动新 queued Run；
  - 写入 `queue_budget_blocked` 审计事件；
  - `/api/queue` 返回 `budget.allowed/reason/warnings`；
- Dashboard 显示 `budget gate: PAUSED/OPEN`。
- 已运行任务不会因新队列闸门被强杀；按当前策略自然结束。

## 测试

- `tests/budget-manager.test.ts`：
  - daily hard limit → canStartNewRun blocked；
  - Run/Model limits；
  - warnings；
  - unknown 不计费用。

## 限制

- 未真实耗尽付费 API；
- 人工增加预算后的恢复操作尚未做专门审批 UI/API；
- 队列被暂停时已排队任务保留。
