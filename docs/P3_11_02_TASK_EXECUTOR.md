# P3-11-02 TaskExecutor 提取报告

## 1. 范围

- 基线：`1db350c`
- 分支：`p3-11-02`
- 只提取 TaskExecutor；
- 不接入 Worker；
- 不修改 Orchestrator 主路径；
- 保留 InProcess legacy 默认路径。

## 2. 提取结果

新增：

- `src/core/task-executor.ts`
  - 输入：Task、Workspace、runId、artifactDir、prompt、Provider、AbortSignal、Ports；
  - 输出：`TaskExecutionResult`；
  - 负责：Provider health/run、文件变化校验、验收测试、Git commit、usage/checkpoint/phase 事件编排；
  - 提供 `pause()` / `resume()` / `cancel()`；
  - 取消传播到 Provider AbortSignal；
  - 错误结构化返回 `errorCode/retryable/blocked`；
  - **不 import StateStore**，所有副作用通过 Ports 回调。

AgentRuntime：

- 保留原始 `executeLegacy`；
- 新增 `executeExtracted`；
- `taskExecutorMode` 默认 `legacy`；
- `MDC_TASK_EXECUTOR=extracted` 才启用新路径；
- 不修改 Orchestrator。

## 3. 接口

```ts
TaskExecutorInput {
  task / workspace / runId / artifactDir / prompt / handoffPrompt
  provider / signal / ports
}

TaskExecutorPorts {
  preflight()
  head()
  writeFile/readFile/listFiles()
  verifyChangedFiles()
  runAcceptance(signal)
  commit()
  log(event)
  checkpoint(phase, summary, data)
  reportUsage(usage)
}
```

Store 相关操作仍由 AgentRuntime 通过 Ports 执行，TaskExecutor 自身不访问 Store。

## 4. 行为对比

| 场景 | Legacy | Extracted |
| --- | --- | --- |
| 84 项现有测试 | 84/84 | 84/84 |
| Provider 成功 | 通过 | 通过 |
| Provider 失败 | 结构化失败 | 结构化失败 |
| 无文件变化 | 失败 | 失败 |
| 测试失败 | 失败 + 测试结果 | 失败 + 测试结果 |
| 预算超限 | budget | budget/blocked |
| 取消 | timeout/timed_out | timeout/timed_out |
| 暂停/恢复 | 无 Task 级 | TaskExecutor 支持 |
| Store 访问 | AgentRuntime | AgentRuntime Ports |
| 默认路径 | 是 | 否，显式开关 |

## 5. 真实回归

### Extracted 真实任务执行

Qwen + DeepSeek 双模型，`MDC_TASK_EXECUTOR=extracted`，Final Reviewer 关闭的隔离回归：

```text
ok = true
tasks = 3
DeepSeek/Qwen worker Completed
integration.commit = 135fe56abcd295642ac68a0961d3921ded2038f4
```

证据：

- `docs/evidence/qwen-deepseek-taskexecutor-real-report.json`
- `docs/evidence/qwen-deepseek-taskexecutor-real-summary.json`

### Final Reviewer 未通过的真实证据

启用 Final Reviewer 后两次真实运行：

1. Final Reviewer 以 High/风格/语义问题拒绝；
2. AI Reviewer 输出非法 JSON。

保留失败证据：

- `docs/evidence/qwen-deepseek-taskexecutor-final-review-failed-report.json`
- `docs/evidence/qwen-deepseek-taskexecutor-final-review-failed-summary.json`

没有修改 Final Reviewer 业务规则来强行通过。

最终状态：**TaskExecutor 真实执行 REAL_PASS；完整含 Final Reviewer 的 extracted 工作流 PARTIAL**。

## 6. 测试证据

- `docs/evidence/unit-tests-p3-11-02-legacy.txt`（84/84）
- `docs/evidence/unit-tests-p3-11-02-extracted.txt`（84/84）
- Dashboard 11/11
- Visual 14/14
- Restart 12/12

## 7. 未完成

- 未接入 Worker；
- 未接入 Orchestrator；
- Worker 协议尚未承载 TaskExecutor；
- 真实进程 kill 恢复未做；
- 2h soak 未做；
- 默认仍为 legacy，需确认后再切换默认或接入 Worker。

## 8. 回滚

```text
MDC_TASK_EXECUTOR=legacy   # 默认
MDC_TASK_EXECUTOR=extracted
```

或直接 revert 本阶段提交。
