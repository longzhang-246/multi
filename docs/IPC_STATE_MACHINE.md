# IPC 状态机设计

## 三套状态

```text
HeartbeatState: alive | stale | lost
ControlState:   idle | pausing | paused | resuming
TaskState:      pending | running | awaiting_ack | completed | failed | blocked | cancelled
```

互不覆盖。

## 终态

```text
completed / failed / blocked / cancelled
```

终态后：

- heartbeat 只更新 heartbeatAt；
- 旧 progress 不改变 TaskState；
- 旧 result 不重复写 Store；
- 不允许重新进入 running。

## 合法转换

```text
pending → running
running → completed | failed | blocked | cancelled
running → paused? (仅 Worker 暂停，不等同任务终态)
paused → running (resume)
```

任务终态不可回退。

## ACK 状态

```text
result_sent → result_acked
result_sent → retry (timeout, max N)
retry exhausted → blocked
```

## StateStore 唯一键

- `(taskId, requestId)` result 唯一；
- `(taskId, checkpointId)` 集成唯一；
- 重复写必须忽略并记录 `duplicate_result` 事件。

## 测试

- heartbeat 与 result 并发；
- pause/resume 与 heartbeat 并发；
- result 重发；
- 终态后旧消息；
- Supervisor 重启恢复。
