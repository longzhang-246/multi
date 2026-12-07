# P3-14-04-C-R8 生产 Control 通道接入

## 实现

- `ControlChannelAdapter` 接入 `WorkerSupervisor.pause/resume/cancel`；
- requestId / ACK / 超时 / 有限重试 / 重复请求缓存；
- `instanceId` generation；
- `dropNextControlAck` 真实 IPC 传输层 ACK 丢弃；
- `ipcLogSnapshot` 记录 host 发送/接收/丢弃；
- 旧 generation requestId 在发送前拒绝；
- Worker 重启生成新 instanceId。

## 未改

- Task 通道；
- Heartbeat 业务逻辑；
- Consensus/Final/Integrator；
- Qwen Commander；
- Critical/High。

## 测试

```text
control-ipc-production = 3/3
npm test = 114/114
dashboard = 11/11
visual = 14/14
restart = 12/12
```

真实 WorkerHost 子进程：

- ACK 丢弃后同 requestId 重试成功；
- 重复 requestId 无第二次 IPC；
- 旧 generation 拒绝；
- 新 generation 正常。

## 未完成

- Worker 终止期间 Control 的真实测试；
- Worker 重启旧 request 的完整重放（当前发送前 generation 拒绝）；
- ACK 延迟真实注入；
- Worker 崩溃 pending 清理；
- 持久化 Inbox/Outbox；
- Task/Heartbeat 通道。

## 状态

| 项目 | 状态 |
| --- | --- |
| 生产 Control requestId/ACK | REAL_PASS |
| ACK 丢失重试 | REAL_PASS |
| 重复 requestId 幂等 | REAL_PASS |
| 旧 generation 拒绝 | REAL_PASS |
| 新 generation | REAL_PASS |
| Worker 终止 pending | NOT_RUN |
| 持久化 | NOT_IMPLEMENTED |
| C-01 | PARTIAL |

本阶段只完成 Control；不进入 Task/Heartbeat/B。
