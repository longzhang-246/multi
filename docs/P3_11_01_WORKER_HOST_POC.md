# P3-11-01 WorkerHost + 单 Worker PoC

## 范围

用户确认先只做 WorkerHost PoC；本阶段**未接入 Orchestrator/AgentRuntime**，未修改 Qwen 总指挥路径。

## 实现

- `src/core/worker/worker-supervisor.ts`
  - WorkerSupervisor；
  - 使用 `SuspendedLauncher.exe` 作为 WorkerHost；
  - 真实 host PID / worker PID；
  - JSONL stdio 协议；
  - ready / heartbeat / phase / result；
  - pause / resume / terminate / restart；
  - 通过 `taskkill /T` + Job 清理。
- `src/worker/worker-main.ts`
  - 独立 Node Worker；
  - 不打开/不写 StateStore；
  - 只支持 PoC 的 `echo` / `sleep`；
  - heartbeat 2s；
  - stdin close 自动退出。
- `tests/worker-supervisor.test.ts`
  - 真实 Worker 进程；
  - 真实 PID；
  - 真实 Job 托管；
  - echo；
  - pause/resume；
  - terminate 后 worker 死亡；
  - restart 新 PID；
  - 无孤儿。

## 真实测试

```text
npm test = 80/80
worker-host-poc = 1/1
```

证据：

- `docs/evidence/unit-tests-p3-11.txt`
- `docs/evidence/worker-host-poc-test.txt`

## 明确限制

- 未接入 AgentRuntime/Orchestrator；
- 未调用 DeepSeek/Qwen Provider；
- 未执行真实任务/测试/Review；
- `jobStatus=managed` 表示 launcher 在 Resume 前已 Assign，不是 Job OS 查询；
- pause 仅暂停 PoC 执行，不是 Provider 请求的可靠暂停；
- 尚不支持 Worker 崩溃自动恢复；
- 尚未做 Supervisor 运行中 kill；
- 尚未做两小时 soak。

这些属于后续阶段，不能把 PoC 当作 Agent 独立进程化完成。
