# P3-14-04-C-R4 IPC 根因与分阶段方案

## 基线

```text
HEAD = 7a1f6f4
npm test = 106/106
```

## 真实根因

- WorkerSupervisor 的 `send()` 只生成 id，无独立 control request/ACK；
- WorkerMain 的 `send()` 使用全局 sequence，heartbeat/control/task 共用一个序号；
- handleMessage 把 heartbeat/pause/resume/task.result 混在 pending 处理；
- seenResults 只能按 id 防重复 resolve，不能保证 StateStore 只写一次；
- 尝试全局 sequence 丢弃会误丢 pause/resume/result；
- 没有持久化 outbox/inbox，Supervisor 重启无法恢复。

## 必须保留

- 现有 WorkerSupervisor 生命周期；
- WorkerMain 的 Provider/TaskExecutor；
- AgentRuntime 的 StateStore 单写；
- ReviewGate/Consensus/Final/Integrator；
- 现有 106 测试基线。

## 分阶段

### A Control

- 独立 control requestId/sequence/ACK；
- pause/resume/cancel 响应与 requestId 绑定；
- 重复 ACK 幂等；
- 不影响 heartbeat/task。

### B Task

- task.result/error 独立 request/result 身份；
- 重复结果只写一次；
- 结果 ACK/有限重传。

### C Heartbeat

- 独立通道；
- 只更新健康，不写任务终态；
- 超时标记 stale/lost。

### D Persistence

- outbox/inbox/journal；
- Supervisor 重启重放未 ACK；
- 有限重试；
- 重复 commit 防护。

## 本阶段实现状态

**NOT_IMPLEMENTED**：本轮没有把未验证的 IPC 修改接入生产；只保留稳定代码和根因设计。  
C-01 不能标记通过，不进入 C-02。
