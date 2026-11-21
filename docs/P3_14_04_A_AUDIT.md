# P3-14-04-A 审计

## 调用链

```text
WorkerSupervisor
→ SuspendedLauncher
→ worker-main
→ executeTask
→ createProvider(deepseek|qwen|openai)
→ Provider tools 写入 Worktree
→ worker 本地测试
→ worker git commit
→ task.result 回传
```

## 已复用

- SuspendedLauncher；
- JSONL stdio；
- Host/Worker PID；
- heartbeat；
- 独立 Worktree；
- 真实 Provider。

## 未接入

- TaskExecutor 未在 Worker 中实例化；
- Supervisor StateStore 未接收 Worker 的 TestResult/Review 流程；
- Orchestrator 未通过 `MDC_WORKER_MODE=worker` 调度；
- Consensus/Final/Integrator 未接 Worker；
- Worker 崩溃 Handoff；
- Job Object OS 验证；
- Worker 只继承指定 Key 未完成。
