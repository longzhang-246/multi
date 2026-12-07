# P3-14 三模型协作系统架构审计

## 基线

```text
HEAD = 37caa9d
branch = p3-14
基础分支 = main
worktree = clean
```

本阶段只做审计和计划，未修改生产代码。

## 1. 当前真实架构

```text
Qwen Commander (HTTP / planner/reviewer)
  → AutonomousOrchestrator
  → Scheduler (DAG, file claim, concurrency)
  → AgentRuntime (目前 in-process)
      → TaskExecutor (可选 extracted)
      → createProvider(deepseek|qwen|openai|codex|scripted)
  → ReviewGate / AI Reviewer / Fixer / Final Reviewer
  → Integrator / WorkspaceManager
  → Store / Budget / Handoff / Dashboard
```

## 2. 模块真实状态

| 模块 | 真实状态 | 关键事实 |
| --- | --- | --- |
| Qwen Commander | REAL_PASS | `QwenCommander`；唯一 Commander |
| DeepSeek Provider | REAL_PASS | `/chat/completions` JSON |
| Qwen Provider | REAL_PASS | OpenAI-compatible |
| GPT Provider | REAL_PASS | `OpenAiProvider`，JSON 文件协议 |
| GPT Reviewer | REAL_PASS | `GptReviewer` |
| Codex Provider | BLOCKED | CLI 登录，quota unknown |
| ModelRegistry | 已实现 | openai ALL_ROLES；codex quota unknown |
| ExecutionRouter | 已实现 | 尊重 providerLocked，但 Qwen plan 不支持 codex executor |
| Scheduler | 已实现 | DAG、文件 claim、concurrency 默认 2 |
| AgentRuntime | 已实现 | 默认 legacy；`MDC_TASK_EXECUTOR=extracted` |
| TaskExecutor | TEST_PASS/REAL_PASS | 无 Store，GPT E2E 使用 extracted |
| WorkerHost PoC | REAL_PASS（PoC） | 真实 PID/Job/终止/重启，仅 echo/sleep |
| WorkerSupervisor | 未接入主路径 | 无 `MDC_WORKER_MODE`，不承载 Provider |
| RunQueue | TEST_PASS | 队列/预算闸门 |
| AgentHealthMonitor | TEST_PASS | in-process run heartbeat；无 Worker PID |
| ContextManager | REAL_PASS（历史） | 80% 续接 |
| BudgetManager | 已实现 | daily/run/model；费用 unknown |
| HandoffCoordinator | REAL_PASS/PARTIAL | DeepSeek↔Qwen 真实；GPT/Codex 未验收 |
| ReviewGate | REAL_PASS | 确定性 + AI Review |
| Final Reviewer | REAL_PASS | B 路径 GPT Final；R3 Final Audit |
| Integrator | REAL_PASS | 真实 Git commit；Fixer 父 worktree 已修 |
| Dashboard | TEST_PASS | 11/11；缺 Worker PID/Job 完整视图 |

## 3. 三模型并行现状

代码已经可以 `createProvider('openai')`，`ModelRegistry` openai ALL_ROLES，Scheduler 可并发。

但：

- Qwen Commander plan 的 `executor` 仅支持 `deepseek|qwen|openai`；
- **codex 不能被 Qwen plan 显式分配**；
- 默认 concurrency=2；
- 当前没有一次真实三任务并行证据；
- Provider 都在 Supervisor 进程内，不是独立 Worker PID；
- 每个任务有独立 worktree，但 Agent 无独立 PID/Job；
- Codex quota unknown，不能自动候选。

结论：**三模型并行 = PARTIAL（架构可扩展，真实验收 NOT_RUN）**。

## 4. 交叉审查现状

- GPT Reviewer 真实通过；
- GPT Final Reviewer B 路径真实通过；
- DeepSeek/Qwen 双向真实；
- `aiReviewers` 已含 `openai`；
- Reviewer 读取真实 Git diff；
- Critical/High 阻止；
- Fixer 父 worktree 已修；
- 达到修复上限后 Final Audit 已接通。

未完成：

- 一次性三模型交叉矩阵（A/B/C 三条同时在同一 Run）；
- Codex Reviewer；
- GPT Fixer 负例闭环已在 P3-13-R3 完成，但三模型混合未复验。

## 5. 自动接管现状

`AgentHandoffCoordinator` 已：

- 分类 Failure；
- checkpoint；
- diff；
- tests；
- usage；
- Handoff；
- Registry fallback；
- 同 worktree 继续。

真实通过：

- DeepSeek → Qwen；
- Qwen → DeepSeek；
- 上下文续接。

未完成：

- DeepSeek → GPT；
- GPT → DeepSeek；
- GPT → Qwen；
- Qwen → GPT；
- Codex 方向（quota unknown）；
- 真实 Worker 进程崩溃/心跳停止。

## 6. Worker 独立进程现状

- WorkerHost PoC 真实：真实 PID、Job、pause/resume/terminate/restart；
- Worker 只支持 echo/sleep；
- 未接入 TaskExecutor；
- 未接入 AgentRuntime；
- 没有 `MDC_WORKER_MODE`；
- 无 Worker heartbeat 到 Store；
- 无 Worker 崩溃 checkpoint/Handoff；
- 无 Worker 恢复。

结论：**Worker 化 PARTIAL，未进入生产主路径**。

## 7. Dashboard 现状

已有：

- 三模型状态；
- DAG；
- 并行时间线；
- Health；
- Queue；
- Handoff/Checkpoint；
- Final Review；
- Token/cost unknown。

缺失：

- Worker PID/Job 实时；
- 三模型并行甘特；
- 当前文件分配；
- 每模型成本对比；
- 故障恢复详情；
- 预算剩余趋势。

## 8. 安全现状

- Key 未入 Git/日志/前端；
- Worktree 隔离；
- Job Object；
- WorkspaceGuard；
- 人工审批；
- Final Reviewer。

未实现：

- OS 级低权限账户；
- AppContainer；
- VM；
- 完整网络隔离。

路径检查不等于 OS 沙箱。

## 9. 关键风险

1. Codex quota unknown 不能自动选择；
2. GPT 成本/费用未知；
3. Worker 进程化会触碰主执行路径；
4. 三模型并行可能放大 API 成本；
5. 交叉审查可能重复读整项目；
6. Handoff 六向路径未验证；
7. 2h soak 未做；
8. R3 DeepSeek 错误仍无原始证据。

## 10. 审计结论

已完成基础能力足以进入 P3-14 实施，但不能宣称三模型完整协作：

- Provider/Reviewer/Orchestrator 可复用；
- 并行/接管/Worker/Soak 仍需分阶段实施；
- 本阶段只提交计划，等待确认。
