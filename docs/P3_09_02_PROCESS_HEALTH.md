# P3-09-02 进程/Agent 健康检测

## 实现增强

`AgentHealthMonitor` 增加：

- `pid`；
- `processAlive`（真实 `process.kill(pid,0)`，EPERM 视为可能存活）；
- `jobStatus` 当前明确 `unknown`（不伪造 Job 状态）；
- 状态：
  - Starting
  - Running
  - Idle
  - Paused
  - Stalled
  - ProcessCrashed
  - ProviderFailed
  - Failed
  - Recovering
  - Completed
  - Blocked
- `ProcessCrashed`：running/failed run 的 PID 不存在；
- `ProviderFailed`：auth/quota/provider/network error；
- 无 heartbeat 数据 → Running，不判死机；
- Dashboard 显示 `pid`。

## 测试

`tests/agent-health.test.ts`：

- Idle / Running / Stalled / Failed；
- ProcessCrashed（PID 999999）；
- ProviderFailed（quota）；
- 无 heartbeat 长任务不误判。

## 限制

- Job Object 真实存活状态尚未从 JobKeeper 查询，显示 unknown；
- 最后输出时间未单独记录；
- Agent 进程真实 kill 故障注入未执行。
