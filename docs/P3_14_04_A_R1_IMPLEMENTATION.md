# P3-14-04-A-R1 实现

## TaskExecutor

`scripts/worker-task-executor.js`：

- 真实 `TaskExecutor`；
- 真实 `createProvider`；
- 本地 ports：读/写、验收测试、commit、usage；
- 不直接写 StateStore；
- 环境只传当前 Provider Key + 必要系统变量。

## 三进程

`scripts/worker-taskexecutor-parallel.js`：

- 三个独立 node 进程；
- 三个 Worktree；
- 三个真实 Provider；
- 真实测试/commit；
- PID、duration、stdout 保存。

## 未实现

- WorkerHost 封装；
- Supervisor 桥接；
- `MDC_WORKER_MODE`；
- Orchestrator 主流程；
- Consensus/Final/Integrator；
- Worker 崩溃/取消/重启/重复消息；
- Job Object。

因此不宣称完整 Worker 主链路完成。
