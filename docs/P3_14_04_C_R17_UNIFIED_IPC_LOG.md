# P3-14-04-C-R17 Worker IPC 与项目统一日志集成

## 已实现

- WorkerSupervisor `ipcEventSink`；
- AgentRuntime 将 sink 传入 WorkerSupervisor；
- Orchestrator 将 IPC 事件转换为项目统一日志事件：
  - projectId/sessionId/runId/taskId/workerId/instanceId/generation；
  - eventId/timestamp；
  - type=worker.ipc；
  - 原始 IPC 文件继续保留。
- 三个真实 Worker 的 IPC 事件汇入同一项目日志测试通过；
- 全量 145/145。

## 未完成

- 日志写入失败时任务状态一致性和 OUTCOME_UNKNOWN 对账；
- 多项目/多会话并行专项；
- 进程异常退出后的索引恢复专项；
- 日志与 Git commit 对账；
- 大量事件/轮转；
- Heartbeat/Task 通道业务改造。

## 状态

| 项目 | 状态 |
| --- | --- |
| Worker IPC 汇入项目日志 | REAL_PASS |
| 三 Worker 真实 IPC | REAL_PASS |
| 原始 IPC 保留 | REAL_PASS |
| 日志失败/任务一致性 | NOT_IMPLEMENTED |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
