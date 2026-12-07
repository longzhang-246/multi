# IPC 恢复设计

## 持久化队列

Host：

- `outbox`：未 ACK 控制/任务消息；
- `inbox`：结果去重键；
- `journal`：sequence、状态、checkpoint。

Worker：

- 已完成 request 的 result cache；
- 未 ACK result 重发；
- shutdown 前等待 ACK。

## 重启

```text
Supervisor 启动
→ 读取 outbox/inbox
→ 重连 worker 或清理孤儿
→ 重发未 ACK 控制/任务
→ 等待 result
→ 幂等写入 StateStore
```

## 丢包

- 超时未 ACK → 有限重发（同 requestId）；
- 重发前检查 result cache；
- 超过 N 次 → Blocked；
- 不无限重试。

## Supervisor 崩溃

- 不能依赖内存 pending；
- 从 journal 重建；
- 已 completed 的 request 不重发；
- Worktree/checkpoint 保留。

## 验收

- ACK 丢失；
- result 丢失；
- Supervisor kill/restart；
- 重复 result；
- 重启无重复 commit。
