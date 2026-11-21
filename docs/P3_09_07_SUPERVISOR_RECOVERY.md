# P3-09-07 Supervisor 重启恢复

## 已验证

- `restart:test = 12/12`：
  - Supervisor 存活；
  - 会话/history 恢复；
  - Dashboard 关闭后重开；
  - attach 恢复；
  - missing/stopped session 拒绝；
  - agent exit state。
- OrchestrationService：
  - interrupted assessment；
  - recover；
  - 已完成任务不重复；
  - 已有 Review 不重复 Fixer。
- 真实 80% 上下文续接。

## 未验证

- 真实运行中 kill Supervisor；
- 机器掉电/异常中断；
- 真实 Job/PID 恢复；
- 小时级恢复。

当前状态：TEST_PASS + PARTIAL，不标 REAL_PASS 生产级恢复。
