# P3-10-04 预算暂停报告

## 实现/测试

- BudgetManager `canStartNewRun()`；
- 任一 Qwen/DeepSeek/Codex 达到每日硬上限 → allowed=false；
- RunQueue `canStart` 阻止新 queued Run；
- `/api/queue` 返回 budget reason/warnings；
- Dashboard 显示 PAUSED/OPEN；
- 审计事件 `queue_budget_blocked`。

测试：

- `tests/budget-manager.test.ts` 低限额：
  - daily calls hard limit；
  - Run/Model 限制；
  - warning；
  - unknown 不计费用。

## 真实限制

- 没有用真实生产预算打爆 API；
- 没有真实低预算服务器跑满队列；
- 人工增加预算后的审批 UI/API 未实现。

状态：**TEST_PASS**，不是 REAL_PASS。
