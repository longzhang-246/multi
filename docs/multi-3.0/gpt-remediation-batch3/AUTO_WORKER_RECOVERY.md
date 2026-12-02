# Worker 自动恢复交付

日期：2026-12-02  
状态：**已实现回收后自动启动真实 Worker；全自动调度器常驻未接入**

## 代码

`src/core/multi3/auto-recovery.ts`

新增：

```text
RecoveryLauncher
runOnceWithWorker()
start()/stop() 异步
审计 AUTO_RECOVERY_WORKER_LAUNCH
```

流程：

```text
扫描过期 Lease
→ recoverExpired 把 Task 置 READY
→ 对每个恢复任务 spawnWorkerProcess
→ 新 Worker claim/执行/完成
→ 记录 launched/errors
```

## 真实进程测试

`tests/multi3/auto-recovery.test.ts`

- 创建 ACTIVE Plan、合法考试档案、过期 Lease。
- 旧 Worker 已死亡。
- 调用 runOnceWithWorker。
- 真实 spawn worker-cli。
- 结果：

```text
recovered=1
launched=1
Task=COMPLETED
task_runs=1
```

测试通过。

## 仍未完成

- 没有常驻 Scheduler 进程调用 start()。
- 没有从 checkpoint 恢复业务上下文。
- 没有最大重试/退避策略。
- 没有自动重启 Scheduler 自身。
- 没有多任务并发自动恢复压力测试。

## 结论

```text
自动起新 Worker：TESTED（单任务真实进程）
完整自动恢复系统：IN_PROGRESS
```
