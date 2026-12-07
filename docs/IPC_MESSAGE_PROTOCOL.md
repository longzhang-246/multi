# IPC 消息协议设计

## 统一信封

```json
{
  "schemaVersion": 1,
  "messageId": "msg_...",
  "requestId": "req_...",
  "taskId": "task_...",
  "workerId": "worker-...",
  "channel": "heartbeat|control|task",
  "sequence": 1,
  "timestamp": "ISO",
  "type": "heartbeat|pause|resume|task.result|task.error|ack",
  "payload": {}
}
```

## 通道

### heartbeat

- 独立 sequence；
- 不 ACK、不写 StateStore 任务状态；
- 只更新 heartbeatAt/健康；
- 不能覆盖 task result/终态。

### control

- pause/resume/cancel/shutdown；
- 独立 requestId；
- Worker 返回 `control.ack`；
- 重复 ACK 幂等；
- ACK 与 requestId 关联，不依赖 heartbeat sequence。

### task

- task.start/progress/usage/result/error；
- 独立 requestId/sequence；
- result 必须 ACK；
- 重复 result 只接受一次；
- 结果未 ACK 可有限重传。

## 幂等键

```text
resultKey = taskId + requestId
controlKey = requestId
```

## 状态规则

- 每个通道独立 `lastSequence`；
- 同通道旧 sequence 记录并忽略状态更新，但不丢弃 pending 匹配的 **result**；
- 终态后旧 heartbeat/progress 不得回退。

## 持久化

- Host outbox/inbox journal；
- Worker result 未 ACK 重发；
- Supervisor 重启重放未 ACK 消息。

## 风险

- ACK 丢失导致重复发送；
- 必须有 result 幂等和 StateStore 唯一键；
- 持久化队列写入失败必须 Blocked。
