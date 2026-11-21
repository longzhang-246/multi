# P3-14-04-C-R15 Worker IPC 自动日志生产集成

## 实现

- `IpcEventLog`：同步单写队列、eventId、递归脱敏、失败抛错；
- WorkerSupervisor：
  - worker.spawn / worker.exit；
  - send / recv；
  - ACK 丢失/延迟；
  - instanceId/generation/requestId；
  - 写入 `ipcLogPath`；
  - 写失败触发 `log-failure` 并设置 lastError。
- AgentRuntime 为每个 Worker 设置 `runs/worker-ipc/<task>-<run>.jsonl`；
- 三个 Worker 共用同一文件测试通过；
- 原始 JSONL 证据：`docs/evidence/worker-ipc-auto.jsonl`。

## 测试

```text
ipc-event-log = 4/4
worker-ipc-auto = 2/2
npm test = 140/140
```

覆盖：并发、写入失败抛错、重启后历史、脱敏、崩溃保留。

## 未完成

- 项目会话文件与 Worker IPC 文件的索引关联（当前 Worker 日志独立）；
- 日志写入失败时任务状态一致性专项；
- 多进程（非单 Supervisor）并发写同一文件；
- Supervisor 崩溃恢复/Inbox/Outbox；
- Task/Heartbeat 通道。

## 状态

| 项目 | 状态 |
| --- | --- |
| Worker IPC 自动 JSONL | REAL_PASS |
| 三 Worker 并发 | REAL_PASS |
| 写失败告警 | TEST_PASS |
| 崩溃后保留 | REAL_PASS |
| 项目会话关联 | PARTIAL |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
