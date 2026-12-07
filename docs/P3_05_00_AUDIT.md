# P3-05-00 基线审计

审计时间：2026-11-21
Git 基线：`e2a7552`
方式：只读审计；不删除/重写已验收模块。

## 1. Git / 环境

```text
HEAD = e2a7552
branch = main
worktree = clean
DeepSeek user env = true
OpenAI user env = false
Supervisor = 运行中（最新代码）
```

Provider 真实状态：

- DeepSeek：available/authenticated；
- Codex：available/authenticated（额度未验证）；
- GPT：无 OpenAI Key，Blocked。

## 2. 现有模块

- Provider：`src/core/providers/{deepseek,codex,scripted}.ts`
- Orchestrator：`src/core/orchestrator.ts`
- Scheduler：`src/core/scheduler.ts`（DAG、并发、取消、task scope）
- AgentRuntime：`src/core/agent-runtime.ts`（worktree、测试、usage、handoff）
- BudgetManager：`src/core/budget-manager.ts`（actual/unknown、preflight）
- ContextManager：`src/core/context-manager.ts`（actual/estimated/not_tracked、续接）
- ReviewGate：`src/core/review.ts`
- GPT Supervisor：`src/core/supervisor/gpt-supervisor.ts`（未配置）
- ExecutionRouter：`src/core/execution-router.ts`（基础能力，未接入 Orchestrator）
- Dashboard：`dashboard/`
- Supervisor：`src/supervisor-main.ts`
- 真实验收：`scripts/real-deepseek-acceptance.js`，证据已提交

## 3. 关键差距

1. 没有统一 ModelRegistry，模型状态/能力/使用量分散；
2. ExecutionRouter 没有接入 Orchestrator；
3. Reviewer 仍默认单一 AI Reviewer，没有跨模型选择；
4. 任务 Provider 由 Planner 固定，不能按实时能力动态分配；
5. 没有模型故障接管到另一个真实模型的结构化流程；
6. GPT/Codex 不可用时必须排除候选，但不能让系统停机；
7. Dashboard 只有基础三 AI 状态，没有完整调度/接管/交叉审查记录。

## 4. 本阶段策略

按 P3-05-01→07 小步实现：

- 先 ModelRegistry；
- 再 Router 接入和交叉 Reviewer 选择；
- 用真实 DeepSeek 做单模型回归；
- GPT/Codex 用真实状态过滤，不伪造跨模型通过；
- 保留现有 Scripted 测试，但不计入 Real AI Passed。

## 5. 结论

现有架构可扩展，不需要重写。真实 DeepSeek 是当前唯一可执行真实开发模型；Codex/GPT 的接口和状态必须保留，候选资格平等，但真实工具能力/可用性决定实际执行。
