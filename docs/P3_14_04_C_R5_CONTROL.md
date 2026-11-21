# P3-14-04-C-R5 Control 通道

## 实现

- `ControlChannelAdapter`：
  - 独立 requestId；
  - ACK 与 requestId 匹配；
  - 超时；
  - 有限重试（max 1..3）；
  - 重复请求幂等缓存；
  - 错误 requestId 拒绝。

- `WorkerSupervisor.pause/resume/cancel` 通过 adapter。
- `worker-main` cancel 响应带 requestId/id。

## 未改动

- Task 通道；
- Heartbeat 通道；
- 持久化 Inbox/Outbox；
- Consensus/Final/Integrator；
- Qwen Commander。

## 测试

```text
control-channel unit = 5/5
worker-supervisor = 1/1（真实 PID/Job/暂停/恢复/终止/重启）
npm test = 111/111
```

## 真实 PID

见 worker-supervisor 测试输出；WorkerHost 真实进程。

## 剩余

- ACK 丢失真实注入（当前为单元模拟）；
- Worker 终止期间 Control 真实注入；
- Worker 重启旧 request 的真实测试；
- 持久化恢复；
- Task/Heartbeat 通道。

## 状态

| 项目 | 状态 |
| --- | --- |
| Control requestId/ACK | REAL_PASS |
| 重复请求幂等 | TEST_PASS |
| 错误 requestId | TEST_PASS |
| 超时/有限重试 | TEST_PASS（单元） |
| 真实 Worker pause/resume | REAL_PASS |
| 持久化 | NOT_IMPLEMENTED |
| C-01 | PARTIAL |
