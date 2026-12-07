# P3-14-04-C-R16 项目日志统一关联与持久化

## 已实现

- `ProjectLogStore`：
  - 项目统一 events.jsonl；
  - 跨进程 lock 文件串行追加；
  - eventId、时间戳、project/session/run/task/worker/provider/instance/generation；
  - 索引重建：会话、任务完成/失败/当前/阻塞、commit、checkpoint、文件、测试、token、故障；
  - 写入失败抛错。
- Orchestrator 将 Store 事件同时写入 session JSONL 和项目统一日志；
- 项目索引在 finish 时重建；
- 三真实 OS 进程并发写入 60×3 验证通过；
- 全量 144/144。

## 证据

- `docs/evidence/project-log-demo/projects/demo/events.jsonl`
- `docs/evidence/project-log-demo/.../index.json`（运行重建）
- `docs/evidence/unit-tests-p3-14-04-c-r16.txt`

## 未完成/限制

- Worker IPC JSONL 尚未自动汇入项目统一 events.jsonl（仍独立文件）；
- 日志失败时任务状态一致性未接入（当前写失败抛错/告警）；
- 权限拒绝/文件占用/进程异常退出的真实注入未做；
- 大量事件压力、轮转、索引重建性能；
- 项目 session 与 IPC 的完整双向索引；
- Inbox/Outbox、Supervisor 崩溃恢复、Task/Heartbeat 通道。

## 状态

| 项目 | 状态 |
| --- | --- |
| 项目统一 JSONL | REAL_PASS |
| 多进程并发 | REAL_PASS |
| 索引重建 | TEST_PASS |
| 日志失败抛错 | TEST_PASS |
| Worker IPC 汇入项目日志 | NOT_IMPLEMENTED |
| 任务状态一致性 | PARTIAL |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
