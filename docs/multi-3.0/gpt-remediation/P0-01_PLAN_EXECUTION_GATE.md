# P0-01 Plan 执行门禁报告

日期：2026-12-02  
状态：**TESTED（核心路径），并发压力未测**

## 修改

`src/core/multi3/tasks.ts`

### refreshReady

只有 Plan Version 状态为 `ACTIVE` 才把 PENDING 任务转 READY；其他状态返回 0，不生成 READY 任务。

### claim

事务内依次校验：

```text
TASK_NOT_FOUND
TASK_NOT_READY
PLAN_NOT_FOUND
PLAN_NOT_ACTIVE:<status>
OWNER_NOT_QUALIFIED
OWNER_PROFILE_NOT_EXAMINED
OWNER_PERMISSION_DENIED:task.execute
OWNER_NOT_PROJECT_MEMBER
```

因此：

```text
PROPOSED + READY = DENIED
APPROVED + READY = DENIED
REJECTED + READY = DENIED
ACTIVE + READY + task.execute = ALLOWED
错误 Plan Version / 不存在 = DENIED
```

### 入口覆盖

WorkerManager、worker-cli、WorkerEngine、OS Worker 都调用 `TaskScheduler.claim()`，没有另写领取逻辑。

## 测试

`tests/multi3/p0-gates.test.ts` PASS：

```text
PROPOSED denied
APPROVED denied
无 task.execute denied
ACTIVE + task.execute allowed
权限撤销后 complete denied
```

`tests/multi3/tasks.test.ts`、`worker.test.ts`、`os-worker.test.ts`、`batch2-crash.test.ts` 全部 PASS。

## 未完成

- 没有真正多进程“激活与 claim 同时发生”的压力测试。
- WorkerManager/Autonomous Run 的旧调用方只通过 Scheduler 间接受益，未逐一加测试。
- Legacy 未验证任务是否可进入新执行链，未做专项断言。

## 结论

```text
P0-01：TESTED（核心），不是最终完成
```
