# P3-14-04 进程证据

## 真实 WorkerHost

```text
hostPids:   24332, 31496, 30864
workerPids: 35024, 25112, 21100
distinctHostPids: 3
distinctWorkerPids: 3
```

并行：

```text
slept 1200ms
slept 1300ms
slept 1400ms
```

每个 Worker 独立 heartbeat：

```text
2026-11-21T08:05:47.839Z
2026-11-21T08:05:47.902Z
...
```

## 重要限制

- 这是 `sleep` 任务，不是 Provider；
- `taskExecutorIntegrated=false`；
- `providerExecuted=false`；
- 不能作为三模型 Worker 真实验收。

## Job Object

`jobStatus=managed` 来自 WorkerSupervisor 内部字段，未通过 `IsProcessInJob` 独立验证。  
因此 OS 级 Job 归属仍 **UNVERIFIED**。
