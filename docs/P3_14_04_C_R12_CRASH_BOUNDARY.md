# P3-14-04-C-R12 Control 剩余故障补测

## 通过

- Resume 期间 Worker SIGKILL：pending 清理，状态 exited/failed；
- Cancel 期间 Worker SIGKILL：不伪造 cancelled/completed，pending 清理；
- Worker 自然异常退出（exit 13）：状态不是 Completed/ready；
- 结果未知请求：Worker 退出后 pending 清理；
- Windows 平台记录：win32 + host/worker PID + instanceId；
- 全量 128/128。

## 未完成

- Worker 未捕获异常（非显式 exit）；
- stdout 意外关闭专项；
- 执行结果未知的持久化恢复；
- Inbox/Outbox；
- Supervisor 重启恢复；
- Task/Heartbeat 通道。

## 状态

| 项目 | 状态 |
| --- | --- |
| Resume 强杀 | REAL_PASS |
| Cancel 强杀 | REAL_PASS |
| 自然异常退出 | REAL_PASS（exit 13） |
| 结果未知 Pending | REAL_PASS |
| 未捕获异常/stdout 关闭 | NOT_RUN |
| 持久化 | NOT_IMPLEMENTED |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
