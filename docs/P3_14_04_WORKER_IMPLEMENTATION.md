# P3-14-04 Worker 实现

## 已完成

- 真实三 WorkerHost 进程：
  - 3 个不同 host PID；
  - 3 个不同 worker PID；
  - 并行 sleep；
  - 独立 heartbeat；
  - pause/resume/terminate/restart 已有 PoC。

- 证据：
  - `docs/evidence/worker-poc-three-processes.json`
  - `docs/evidence/worker-poc-three-processes.txt`

## 未完成

- 未增加 `MDC_WORKER_MODE`；
- 未将 TaskExecutor 接入 Worker；
- 未在 Worker 中调用 DeepSeek/Qwen/GPT Provider；
- 未实现三模型真实 Worker 并行；
- 未实现 Worker 崩溃恢复/Handoff；
- 未独立验证 Job Object OS 状态；
- 未限制 Worker 只能访问自己的 Worktree（OS 级）。

## 默认

仍是：

```text
MDC_WORKER_MODE 未实现
inprocess 为实际默认
```

没有把 echo/sleep Worker 冒充真实模型 Worker。
