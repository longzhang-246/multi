# P3-14-04-A-R2 实现

## 运行模式

`MDC_WORKER_MODE=worker`：

- AgentRuntime 读取开关；
- 创建 TaskWorktree；
- 启动 WorkerSupervisor；
- isolateEnv 只传必要系统变量 + 当前 Provider Key；
- Supervisor 写 Run/Usage/TestResult/Heartbeat；
- Worker 返回结果。

默认未设置：

```text
inprocess
```

## 真实 Orchestrator

```text
Qwen Commander
→ Scheduler
→ WorkerSupervisor (3 workers)
→ DeepSeek/Qwen/GPT
→ tests
→ ReviewGate
→ Consensus
→ Final
→ Integrator
→ commit 4ba1313
```

## 未实现

- Worker 内 TaskExecutor；
- 协议 sequence/乱序/幂等；
- Worker timeout/cancel/kill/restart 负例；
- Job Object IsProcessInJob；
- 重复 Commit 防护验收。
