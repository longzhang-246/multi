# P3-06-00 最新代码审计

> 后续更新：审计时 `DASHSCOPE_API_KEY=False` 是当时真实状态。用户随后完成配置；P3-06-01 真实预检已通过（HTTP 200、qwen-max、usage 20/6）。Qwen Provider/Commander 已实现，但真实 Commander 完整闭环仍有失败，见 `docs/P3_06_02_QWEN_COMMANDER.md`。

审计时间：2026-11-21
实际检查：

```text
HEAD = 366bbca
branch = main
worktree = clean
```

未修改业务代码；只生成本审计文档。

## 1. 环境与真实状态

```text
DASHSCOPE_API_KEY = 不存在
QWEN_BASE_URL = 空
QWEN_MODEL = 空
OPENAI_API_KEY = 不存在
```

Supervisor：

```text
PID = 404
URL = http://127.0.0.1:63535
```

真实 ModelRegistry（`GET /api/models`）：

```text
DeepSeek  deepseek-chat  Online   quota ok
Codex     codex-cli      Online   quota unknown
OpenAI    gpt-4o-mini    Blocked
```

**Qwen 当前不存在于 Provider、Registry、Dashboard，也没有 API Key。**

因此 Qwen 的真实 Provider 预检、Qwen 总指挥、Qwen 跨模型接管，当前全部 **Blocked**，不能标记 Online/真实通过。

## 2. 现有模块审计

### 2.1 ModelRegistry

`src/core/model-registry.ts`

- 已有统一状态：Online / Offline / Blocked / QuotaExhausted / AuthenticationFailed / RateLimited / Error；
- 已有 capabilities（roles/streaming/tools/structuredOutput/context/languages）；
- 已有真实 usage、cost、successRate、averageResponseMs、concurrency；
- 当前硬编码注册：

```text
deepseek
codex
openai (GPT Supervisor)
```

- `ProviderKind` 当前为 `codex | deepseek | scripted | openai`；
- 没有 `qwen`；
- 自动候选要求 quota=ok；Codex quota unknown 被排除。

结论：可以复用；Qwen 必须扩展 `ProviderKind`、DEFAULT_MODEL_CAPABILITIES、注册循环，不能另建 Registry。

### 2.2 ExecutionRouter

`src/core/execution-router.ts`

- 已支持 auto/lowest_cost/highest_success/fastest/specified/collaborative；
- 已接入 Orchestrator：任务 materialize 后写回 Provider；
- 指定模型不可用会抛错，不静默切换；
- 但候选来自 Registry；Qwen 未注册前不能选择。

结论：可复用；只需扩展 Qwen Registry，不需要新 Router。

### 2.3 FailureHandler / AgentHandoffCoordinator

`src/core/failure-handler.ts`
`src/core/agent-handoff-coordinator.ts`

已具备：

- 错误分类：timeout/quota/auth/unavailable/rate/process/context/heartbeat；
- quota/auth 禁止同 Provider 无限重试；
- 同 Provider 普通重试明确标记 `same_model_retry`；
- 跨 Provider 选择来自 Registry；
- 接管前保存 Git HEAD、未提交 diff、checkpoint、测试、真实 usage；
- 生成 failure Handoff；
- 更新同一个未完成任务 Provider + handoffId，重新 Ready；
- 不创建第二个 Agent 同时写同一文件；
- 最多 2 次接管。

真实证据：DeepSeek timeout → Handoff → DeepSeek 读取 Handoff 续接 → 测试/集成通过（`same_model_retry`）。

结论：**现有接管机制可以接受不同 Provider**（`chooseFallback` 从 Registry 选其他 Provider），无需另建接管引擎；但真实 Qwen/Codex 接管尚未执行。

### 2.4 Handoff 与 checkpoint

`Handoff` 已包含：

- goal/completed/filesChanged/tests/unresolved/nextSteps；
- contextUsage（actual/estimated/not_tracked）；
- checkpointId；
- kind=failure；
- failedProvider/failureType/errorMessage；
- gitHead/baseCommit/diff；
- takeoverCount。

`AgentRuntime.buildPrompt` 已读取 `task.handoffId` 并注入 Handoff。

结论：新 Provider 可以读取原 checkpoint/Handoff；但需要真实 Qwen 调用才能证明。

### 2.5 Orchestrator / OrchestrationService

`AutonomousOrchestrator`：

- Planner → Scheduler → AgentRuntime → ReviewGate → Fixer → Tester → Integrator；
- 已接 ModelRegistry / ExecutionRouter；
- `onFailure` 已接 HandoffCoordinator；
- 已接 BudgetManager/ContextManager/ReviewGate/WorkspaceGuard；
- AI Planner 分支仍硬编码 `provider: 'deepseek'` 进行预算预检和 usage 记录；
- `plannerMode: 'ai'` 仍依赖注入的 `aiPlanner`（当前服务器注入 DeepSeekPlanner）。

`OrchestrationService`：

- runId、SSE、pause/resume/cancel/timeout/recovery；
- 已通过 `setModelRegistry` 接受 Registry；
- 后台模型路由复用 Orchestrator。

结论：执行链路完整，可复用。**总指挥与执行 Agent 尚未真正解耦**：没有统一的 Commander 接口；Qwen 不能直接接管当前 AI Planner 路径。

### 2.6 GPT Supervisor

`src/core/supervisor/gpt-supervisor.ts`

- 有 `role=commander`；
- 有 `plan/review`；
- 有 BudgetManager 记录；
- 但只通过 `/api/gpt/status` 暴露状态，**未接入 Orchestrator 作为 Commander**；
- GPT 无 Key，Blocked。

结论：可复用其接口模式；Qwen 总指挥应复用/抽象 Commander 接口，而不是复制一套 Orchestrator。

### 2.7 Dashboard

- 三 AI 指挥台；
- DeepSeek/Codex/OpenAI 状态与 metrics；
- modelRoutes；
- failure Handoff 交接时间线；
- Dashboard E2E 9/9（上次验证）；
- 没有 Qwen 卡片、Qwen 决策记录、Qwen 总指挥状态。

结论：可复用；需要增加 Qwen 状态而不是重写。

### 2.8 BudgetManager

- DeepSeek/Codex 执行调用经过 AgentRuntime；
- AI Planner/Reviewer 通过 Orchestrator 记录；
- GPT Supervisor 可选 BudgetManager；
- Qwen 未接入；
- Orchestrator AI Planner 的记录 provider 仍写死 deepseek，Qwen Commander 接入时必须改为实际 commander provider；
- 真实 usage 才计费，unknown 不伪造。

结论：可复用；Qwen 调用必须走同一 BudgetManager，并修正 Commander 的 provider/purpose/model 记录。

## 3. 七个关键问题结论

1. **接管能否接受不同 Provider？**
   代码层可以。Registry 选择不同于 failedProvider 的候选；但没有 Qwen Provider，Codex quota unknown，真实跨 Provider 接管 Blocked。

2. **Handoff 是否完整保留模型上下文？**
   已保留 goal/completed/files/diff/tests/checkpoint/usage/nextSteps；真实 DeepSeek 同模型续接通过。

3. **新 Provider 能否读取原 checkpoint？**
   代码通过 `task.handoffId` 注入；真实跨 Provider 未验证。

4. **新模型能否在原 worktree 安全续接？**
   代码复用同一个 task/worktree，先 checkpoint 再重试；禁止并发写。真实同模型已通过；跨 Provider Blocked。

5. **Reviewer 能否与 Developer 不同模型？**
   已有 `aiReviewers`/Registry 选择不同 Provider 的机制与单测；真实不同模型 Blocked。

6. **总指挥是否与执行 Agent 解耦？**
   部分解耦：ModelRegistry/ExecutionRouter 与执行 Agent 已独立；但没有统一 Commander 接口，GPT Supervisor 未接入 Orchestrator，Qwen 不存在。

7. **预算是否覆盖所有真实模型调用？**
   DeepSeek/Codex/GPT 已有路径；Qwen 完全未接；AI Planner 的 provider 仍写死 deepseek，接入 Qwen 总指挥时必须修正。

## 4. 本阶段可复用模块

禁止重建：

- ModelRegistry；
- ExecutionRouter；
- FailureHandler；
- AgentHandoffCoordinator；
- ContextManager；
- ReviewGate；
- BudgetManager；
- Scheduler/AgentRuntime；
- OrchestrationService；
- Dashboard/ConPTY/Supervisor。

## 5. P3-06-01 前置阻塞

在实现 Qwen Provider 前必须满足：

1. Windows 用户环境变量 `DASHSCOPE_API_KEY` 存在（当前 false）；
2. `QWEN_BASE_URL`、`QWEN_MODEL` 配置或明确默认值；
3. 最小真实 API 请求 HTTP 200；
4. 返回真实模型内容；
5. 有真实 usage 才标记 actual，否则 unknown；
6. 不允许把 Qwen 标记 Online 或总指挥，直到 3/4 通过。

当前第一步只完成审计，没有启动 Qwen Provider 开发或真实请求。

## 6. 建议的实施顺序（下一步，不在本次执行）

1. 扩展 `ProviderKind` + Qwen Provider + Registry + provider factory；
2. 最小真实 Qwen 预检，生成 `docs/evidence/qwen-preflight-report.json`；
3. 抽象 Commander 接口，接入现有 Orchestrator；
4. Qwen Supervisor 使用现有 ModelRegistry/Router/Budget/Scheduler；
5. Qwen 总指挥下 DeepSeek/Codex 平等执行；
6. 真实 Qwen + DeepSeek 跨模型接管（需 Qwen Key）；
7. Dashboard 增加 Qwen/Commander 决策；
8. 最后再做三方验收。

## 7. 结论

现有 P3-05 架构足以承载 Qwen，无需重写。真正阻塞是：

```text
Qwen API Key 不存在
Qwen Provider/Registry/Supervisor 尚未实现
Commander 与 Orchestrator 尚未解耦
Codex 额度未验证
```

因此当前 **Qwen 不能担任真实总指挥**，不能标 Online，也不能伪造 Qwen 真实验收。
