# P3-08-02 AgentHealthMonitor

## 实现

`src/core/agent-health.ts`

状态：

```text
Starting / Running / Idle / Paused / Stalled / Failed / Recovering / Completed / Blocked
```

基于真实 Store：

- Agent 当前任务/当前 run；
- run 状态；
- heartbeatAt；
- heartbeat 年龄；
- errorCode/message。

关键规则：

- 有 heartbeat 且超时 → Stalled；
- **没有 heartbeat 数据时只显示 Running，并明确 `无 heartbeat 数据（不判死机）`**；
- failed/crashed → Failed；
- timed_out → Stalled；
- cancelled → Failed；
- 无任务 → Idle。

API：

```text
GET /api/agents/health
```

Dashboard 新增 Agent Health/Queue 面板。

## 测试

`tests/agent-health.test.ts`：

- Idle；
- Running；
- Stalled（旧 heartbeat）；
- Failed；
- 无 heartbeat 长任务不误判。

## 限制

- 尚未接入 Provider 实时健康轮询；
- 心跳超时只基于真实 heartbeatAt，不伪造；
- OS 进程崩溃需更多真实故障注入。
