# P3-14-04-C-R10 Control 故障与 Pending 生命周期

## 通过

- ACK 超时后有限重试，最终状态正确；
- Worker 强杀时 pending 清理，不永久挂起；
- 运行中 cancel 真实停止 sleep；
- 重复 cancel 只发送一次；
- R8 的 ACK 丢弃/重复/旧 generation 继续通过；
- R9 的 ACK 延迟/heartbeat 隔离继续通过。

## 真实进程

WorkerSupervisor + WorkerHost 真实子进程；测试记录 worker PID、instanceId、requestId、ipcLog、pendingCount。

## 未完成

- Worker 崩溃（非主动 terminate）pending 清理；
- ACK 迟到覆盖终态的专项；
- 持久化 Inbox/Outbox；
- Supervisor 重启恢复；
- Task/Heartbeat 通道。

## 状态

| 项目 | 状态 |
| --- | --- |
| Pending 生命周期 | REAL_PASS |
| 强杀 pending | REAL_PASS |
| Cancel | REAL_PASS |
| ACK 超时重试 | REAL_PASS |
| 持久化 | NOT_IMPLEMENTED |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
