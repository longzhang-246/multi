# P3-14-04-C-R11 Worker 崩溃与迟到 ACK

## 通过

- Worker 执行 pause 时强杀：真实 OS SIGKILL，pending 清理，状态 exited/failed；
- ACK 超时后 6s 迟到 ACK：不覆盖已确定的 paused 状态；
- Worker 重启后旧 generation ACK 注入被拒绝；
- 新 generation pause 正常；
- 全量 124/124。

## 未完成

- resume/cancel 执行期间强杀的独立测试；
- Worker 自然异常退出（非 SIGKILL）测试；
- 执行结果未知的分类/恢复；
- 持久化 Inbox/Outbox；
- Supervisor 重启恢复；
- Task/Heartbeat 通道。

## 状态

| 项目 | 状态 |
| --- | --- |
| Worker 强杀 pending | REAL_PASS（pause） |
| 迟到 ACK | REAL_PASS |
| 旧 generation ACK | REAL_PASS |
| resume/cancel 强杀 | NOT_RUN |
| 持久化 | NOT_IMPLEMENTED |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
