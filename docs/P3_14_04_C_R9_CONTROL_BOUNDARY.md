# P3-14-04-C-R9 Control 边界验收

## 已通过

- 真实 ACK 延迟（150ms）后 Control 成功；
- Worker 重启生成新 instanceId/generation；
- 旧 generation requestId 拒绝；
- 新 generation 正常 pause；
- heartbeat 不影响 Control；
- R8 的 ACK 丢弃重试、重复 requestId 幂等继续通过；
- 全量 117/117。

## 未完成

- Worker 执行 pause/resume/cancel 期间被强杀的真实测试；
- Worker 崩溃后 pending 自动结束测试；
- ACK 超时 pending 清理的独立测试；
- cancel 的真实 Worker 测试；
- 持久化 Inbox/Outbox；
- Supervisor 重启恢复。

## 状态

| 项目 | 状态 |
| --- | --- |
| ACK 延迟 | REAL_PASS |
| 旧 generation 拒绝 | REAL_PASS |
| 新 generation | REAL_PASS |
| heartbeat 不干扰 Control | REAL_PASS |
| Worker 终止 pending | NOT_RUN |
| Worker 崩溃 pending | NOT_RUN |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
