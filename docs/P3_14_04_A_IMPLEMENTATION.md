# P3-14-04-A 实现

## 新增

- `worker-main` 支持 `executeTask`；
- `WorkerSupervisor.executeTask`；
- 子进程真实调用 `createProvider`；
- 子进程本地文件工具、测试、Git commit；
- 返回 `task.result` / `task.error`、usage、PID、duration。

## 三个真实 Provider

```text
DeepSeek Worker -> src/moduleA.js
Qwen Worker     -> src/moduleB.js
OpenAI Worker   -> src/moduleC.js
```

三个独立进程、独立 Worktree、真实 API、真实测试、独立 commit。

## 未实现

- `MDC_WORKER_MODE` 生产开关；
- TaskExecutor 在 Worker 内执行；
- Supervisor 单写 StateStore 接收 Worker 结果；
- Orchestrator 集成；
- Consensus/Final/Integrator；
- 生产默认切换。

因此只完成 **Provider-in-Worker proof**，不是完整生产 Worker 化。
