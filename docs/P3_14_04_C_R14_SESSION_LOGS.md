# P3-14-04-C-R14 自动日志与项目会话

## 已实现

- `ProjectSessionLog`：
  - 每个项目独立 session-NNN.jsonl；
  - 自动追加；
  - 按 seq 去重；
  - 密钥字段 REDACTED；
  - index.json 记录会话、前一 session、事件数、时间。
- Orchestrator 订阅 Store `event`，自动写入当前项目会话日志；
- Store 原有全局 events.jsonl 保留；
- 写失败直接抛出，不静默；
- 测试：
  - 自动追加/去重/脱敏；
  - 第二会话不覆盖第一会话，previousSessionId 关联；
  - 全量 134/134。

## 未完成

- WorkerSupervisor 的 IPC/heartbeat 自动落盘（当前仍为内存 ipcLog + 测试手动 export）；
- 多 Worker 并发日志的真实压力测试；
- 软件异常退出后的会话恢复专项；
- 日志写入失败的真实注入；
- 大量日志/轮转；
- 项目会话的已完成/未完成任务、checkpoint、token 汇总索引；
- Inbox/Outbox 持久化。

## 状态

| 项目 | 状态 |
| --- | --- |
| 项目会话 JSONL | REAL_PASS |
| Store 事件自动追加 | REAL_PASS |
| 去重/脱敏 | REAL_PASS |
| 多会话关联 | REAL_PASS |
| Worker IPC 自动落盘 | PARTIAL/NOT_IMPLEMENTED |
| 日志失败注入 | NOT_RUN |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
