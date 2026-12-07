# P3-07-01 双模型真实并行

## 实现

- Qwen Commander 在 plan 中输出每个任务的 `executor`；
- QwenCommander 将 `executor` 写入 PlannedTask/Provider，并设置 `providerLocked`；
- Orchestrator 不再把所有任务强制覆盖为单一 Provider；
- ExecutionRouter 跳过 Commander 已锁定的任务；
- 每个任务仍由 Scheduler/AgentRuntime 创建独立 Git worktree/分支。

## 真实验收

测试工程：`test-projects/deepseek-acceptance`

真实命令：

```text
QWEN_ACCEPTANCE_MODE=parallel npm ... script
```

结果：

```text
ok = true
tasks = 3
usage = 5 (actual)
parallel.workerRuns = 2
parallel.overlapping = true
parallel.startDeltaMs = 233
integration.passed = true
integration.commit = 7d00d7855e3249eb5b92be84b0a372c2be5cfec8
```

任务分配：

```text
src/slug.js  → DeepSeek
src/math.js  → Qwen
集成任务      → DeepSeek
```

证据：

- `docs/evidence/qwen-deepseek-parallel-report.json`
- `docs/evidence/qwen-deepseek-parallel-summary.json`

## 独立环境

每个 Task 由 AgentRuntime 使用自己的 workspace/branch；Qwen 和 DeepSeek 不共享可写工作区。

文件声明：

- `src/slug.js`
- `src/math.js`

无重叠，Scheduler 不触发文件冲突。

## 结论

DeepSeek + Qwen 双模型真实并行 **通过**。

Codex 仍因 quota unknown 被自动候选排除，未参与。
