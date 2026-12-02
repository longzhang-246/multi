# Batch 2 核心机制报告

日期：2026-12-02

## CORE-02 Worker Lease/崩溃恢复

测试文件：`tests/multi3/batch2-crash.test.ts`

真实过程：

1. 启动独立 `worker-cli` 子进程，runtime=hang。
2. 确认任务 RUNNING。
3. `child.kill()` 强制终止。
4. 将 lease 置为过期。
5. `recoverExpired()` 恢复任务为 READY。
6. 旧 fencing token 提交被拒绝。

结果：

```text
killedPid=33684
recovered=READY
staleFencing=1
stale submit rejected
```

## CORE-05 进度/关键路径

`ProgressService` 新增：

- `atRisk`
- `deliveryReady`
- 关键任务 BLOCKED/FAILED 时百分比保持 0

测试：`batch2-projects.test` 三任务 DAG，T2 阻塞：

```text
atRisk=true
deliveryReady=false
percent=0
```

## CORE-07 追溯

新增 `trace.ts`：

```text
delivery → plan version → tasks → task_runs → runtime_runs → reviews → test_results → actual artifacts
```

E2E 验证：

```text
traceArtifacts=1
traceTasks=2
delivery=DELIVERED
```

## CORE-08 交付复核

新增 expected artifact SHA。

测试：真实文件 original → PASS；改写为 tampered → `HASH_MISMATCH:dist/app.exe`、BLOCKED。

## 未完成

- CORE-06 统一状态机未做。
- CORE-02 自动重启未做，只做恢复。
- CORE-05 预计工作量权重未做，按任务数/关键路径。
- CORE-07 trace API 已加，但没有 UI 追溯页。
- CORE-08 BOSS Waiver 未完整。
