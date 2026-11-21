# P3-14-04-C-R13 Worker 异常退出与 IPC 中断

## 通过

- Worker 未捕获异常退出；
- Worker 未处理 Promise 异常退出；
- stdout 关闭但 Worker 仍存活：不当作进程退出，Control 结果 OUTCOME_UNKNOWN；
- stdin/Pending 中断：OUTCOME_UNKNOWN，Pending=0；
- JSONL 导出（测试手动调用 exportIpcLog）；
- 全量 132/132。

## 未完成/限制

- JSONL 尚未自动持久化（当前显式导出）；
- 执行结果未知后的恢复/对账仍未接入；
- Inbox/Outbox 持久化；
- Supervisor 重启恢复；
- Task/Heartbeat 通道；
- 其他无依赖任务隔离未在本轮验证。

## 状态

| 项目 | 状态 |
| --- | --- |
| 未捕获异常 | REAL_PASS |
| 未处理 Promise | REAL_PASS |
| stdout 关闭 | REAL_PASS |
| IPC 中断 | REAL_PASS |
| OUTCOME_UNKNOWN | REAL_PASS |
| 自动 JSONL | PARTIAL（手动导出） |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
