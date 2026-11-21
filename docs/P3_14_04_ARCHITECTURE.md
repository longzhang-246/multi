# P3-14-04 Worker 架构审计

## 基线

```text
HEAD = f89f205
branch = p3-14-04
```

## 现状

```text
Supervisor
├── Qwen Commander
├── WorkerHost PoC (sleep/echo)
├── AgentRuntime (in-process)
├── TaskExecutor (仅 MDC_TASK_EXECUTOR=extracted)
└── Integrator
```

## 可复用

- `WorkerSupervisor`：SuspenedLauncher、JSONL stdio、host/worker PID、heartbeat、pause/resume、terminate/restart；
- `WorkerSupervisor` 真实三进程验证：3 host PID、3 worker PID；
- `TaskExecutor` 已支持 Provider、文件、测试、commit ports；
- Store 仍由 Supervisor 单写。

## 缺口

- `MDC_WORKER_MODE` 不存在；
- Worker 只支持 `sleep/echo`；
- TaskExecutor 未接入 Worker；
- Provider 未在 Worker 进程执行；
- 三模型真实 Worker 进程未实现；
- Job Object 仅有 launcher 的 `managed` 返回，未独立通过 Windows API 验证；
- Worker 崩溃的 checkpoint/Handoff 恢复未接入 TaskExecutor；
- API Key 通过 `...process.env` 传入 Worker，范围过大。

## Job Object

`WorkerSupervisor.snapshot().jobStatus` 当前直接来自内部状态，不是 `IsProcessInJob` 的 OS 断言。因此不能宣称 Job 已由 OS 独立核实。

## 结论

WorkerHost PoC 可复用；生产 Worker 化 **NOT_IMPLEMENTED/PARTIAL**。
