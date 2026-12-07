# T04 任务 DAG 与调度系统专项验证

日期：2026-12-02  
结论：**DAG、Lease、Fencing、单领、崩溃恢复通过；重试/暂停/超时未完整接入 3.0 引擎**

## 代码

```text
src/core/multi3/plans.ts       DAG 校验
src/core/multi3/tasks.ts       Scheduler/Lease/Fencing
src/core/multi3/worker.ts      WorkerEngine
src/core/multi3/worker-cli.ts  真实 OS 进程
src/core/multi3/runtime.ts     RuntimeExecutor
```

## 数据库

```text
plan_tasks
task_dependencies
task_runs
task_leases
outbox
runtime_runs
```

## 测试命令与结果

```text
node dist/tests/multi3/tasks.test.js       PASS
node dist/tests/multi3/worker.test.js      PASS
node dist/tests/multi3/os-worker.test.js   PASS
node dist/tests/multi3/recovery_anchor.test.js PASS
```

日志：`logs/multi3/tasks.test.log` 等。

## 已验证

- 依赖未完成的任务不能 claim。
- DAG 循环在 Plan 提案阶段拒绝。
- 同一 READY 任务只能被一个 Worker claim。
- 两个真实 OS 进程同时领取：一个成功，另一个 `TASK_NOT_READY`；`task_runs=1`。
- 旧 fencing token 不能提交完成。
- 过期 Lease 可以恢复为 READY。
- 成功任务写 evidence + outbox + COMPLETED。
- 失败任务写 FAILED + outbox + 删除 lease。
- 幂等键重复时返回已有 run，不重复建 run。
- 外部审计锚点恢复测试通过。

## 未完成/未验证

1. 3.0 `TaskScheduler` 没有完整接入暂停/恢复、重试退避、超时取消。
2. Worker 进程崩溃后自动重启未做，只做了 Lease 过期恢复。
3. Outbox 只写入，没有完整 relay 消费者。
4. 没有真实多任务并行压力测试（只双进程单任务）。
5. 没有使用真实 Provider 的长任务超时测试。

## 重点问题回答

**两个 Worker 同时抢一个任务？**

只有一个成功；另一个 `TASK_NOT_READY`，数据库只有一条 run。

**执行中崩溃重启会不会重复？**

已有 Lease/Fencing 可阻止旧 token 提交；未做真实 worker 自动重启，只做恢复测试。

**依赖未完成能否提前运行？**

不能；`refreshReady` 和 claim 都检查依赖，测试通过。
