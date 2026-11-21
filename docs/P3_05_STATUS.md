# P3-05 三 AI 平等协作与智能调度：实施状态

基线：`e2a7552` → 本阶段分支 `p3-05`

## 一、已完成

### P3-05-00 审计

- `docs/P3_05_00_AUDIT.md`
- 确认现有模块、Git、Provider 状态和差距；
- 未删除/重写已验收功能。

### P3-05-01 统一 ModelRegistry

实现：`src/core/model-registry.ts`

- DeepSeek / Codex / GPT（openai）统一注册；
- 状态：Online / Offline / Blocked / QuotaExhausted / AuthenticationFailed / RateLimited / Error；
- 状态来自真实 Provider health，没有 Key 的 GPT 为 Blocked；
- 能力：roles/streaming/tools/structuredOutput/contextLimit/languages；
- 指标：真实 usage、calls、input/output tokens、cost、成功率、平均耗时、并发；
- **quota=unknown 的模型不会进入自动候选**；指定时必须明确失败，不能静默切换；
- `/api/models` 返回真实 Registry。

测试：

```text
tests/model-registry.test.ts
# 3 pass
```

### P3-05-02 Router 接入 Orchestrator

实现：

- `ExecutionRouter.routeFromRegistry()`
- `AutonomousOrchestrator` 通过 Registry 在 materialize 后分配任务 Provider；
- fixer 任务创建后也路由；
- 记录 `modelRoutes` 和真实选择原因；
- 支持 strategy：auto/lowest_cost/highest_success/fastest/specified/collaborative；
- `specified` 不可用时报错，不静默切换；
- `OrchestrationService.setModelRegistry()`，后台 Run API 使用同一 Registry；
- Server `/api/models`、Dashboard 显示真实状态与 metrics。

测试：

```text
tests/orchestrator-registry.test.ts
tests/model-registry.test.ts
```

### P3-05-04 跨模型 Reviewer 基础

实现：

- `aiReviewers` / `aiReviewerForTask` / Registry 选择；
- 优先选择与 Developer 不同的 Reviewer；
- 只有一个模型时回退并标记 `single_model`；
- 跨模型测试：DeepSeek Developer → Codex Reviewer 的 Reviewer 选择通过单元测试；
- Fixer 仍由 ReviewGate 创建，修复后重新 Review + Test。

真实限制：

- Codex 额度 unknown，当前不会进入自动候选；
- 因此没有真实 DeepSeek Developer → Codex Reviewer 证据；
- 不能标记跨模型真实通过。

### P3-05-06 Dashboard

现有三 AI 面板升级：

- `/api/gpt/status` + `/api/models`；
- 真实 calls/tokens/cost/success/metrics；
- 角色说明平等：Planner/Developer/Reviewer/Fixer/Tester/Integrator；
- GPT 未配置显示 Blocked；
- DeepSeek Online；
- Codex Online 但 quota unknown；
- Dashboard E2E 10/10（含 takeoverTimeline）。

### P3-05-07 安全与预算

- DeepSeek/Codex 调用继续经过 BudgetManager；
- GPT 调用也支持 BudgetManager（provider=openai）；
- actual/unknown 区分；
- API Key 不进入 Git/日志；
- 单任务/每日调用、费用、最大修复、最大运行时间、并发限制保留；
- 超预算阻止。

## 二、真实 DeepSeek 回归（当前 P3-05 代码）

已重新运行完整闭环，不是历史结果：

```text
realAi = true
provider = deepseek
ok = true
usageCalls = 7
actualUsage = true
aiReviews = 3
tests = 4
integration.commit = 6c326985e800a455a6ed366a10a0ff398e741254
```

- 两个真实 Developer 并行；
- 注入 eval/密码错误；
- 真实 AI Reviewer 发现；
- Fixer 修复；
- 最终代码无 eval/密码；
- 集成测试 exit 0；
- 真实 usage 7 次全部 actual。

证据：

- `docs/evidence/real-deepseek-acceptance-report.json`
- `docs/evidence/real-deepseek-git-diff.patch`
- `docs/evidence/real-deepseek-provider-responses/`
- `runs/real-deepseek-acceptance/report.json`

## 三、最终验收矩阵

| 项 | 状态 | 说明 |
| --- | --- | --- |
| A DeepSeek 单独完成 | 真实通过 | 当前代码重跑 |
| B Codex 单独完成 | Blocked | 额度 unknown，未真实运行 |
| C GPT 单独完成 | Blocked | 无 OpenAI Key |
| D 自动选择模型 | 部分通过 | Registry/Router/Orchestrator 单测；真实只有 DeepSeek |
| E 两个模型同时开发 | Blocked | Codex 额度 |
| F 三个模型同时开发 | Blocked | GPT/Codex |
| G DeepSeek 开发、Codex 审查 | Blocked | 选择逻辑单测通过，无真实 Codex |
| H Codex 开发、DeepSeek 审查 | Blocked | 同上 |
| I GPT 交叉协作 | Blocked | 无 GPT Key |
| J Review 后自动 Fixer | 真实通过 | 本次重跑 |
| K 修复后重新 Review/Test | 真实通过 | 本次重跑 |
| L 额度耗尽自动安全接管 | 部分通过 | 真实 DeepSeek timeout 同模型恢复通过；真实跨模型 Blocked |
| M 真实 80% 上下文续接 | 未真实验证 | 当前真实使用约 4%；测试框架有阈值行为 |
| N 超预算阻止 | 单测/逻辑通过 | 无真实付费请求被故意打爆 |
| O Review+Test 才合并 | 真实通过 | Integration 测试 exit 0 |

## 三-A、自动接管（P3-05-05）

- `failure-handler.ts` + `agent-handoff-coordinator.ts`；
- Scheduler `onFailure`；
- 保存 worktree checkpoint、diff、HEAD、tests、usage；
- quota/auth 不允许同 Provider 无限重试；
- timeout 无跨模型候选时明确 `same_model_retry`；
- 真实 DeepSeek timeout → Handoff → 同模型读取 Handoff 续接 → 测试/集成通过。

证据：`docs/P3_05_05_TAKEOVER.md`、`docs/evidence/real-deepseek-takeover-summary.json`。

## 三-B、结构化 Reviewer（P3-05-08）

- `findings`：Critical/High/Medium/Low、file、line、issueType、explanation、suggestedFix；
- reviewerProvider/reviewerModel/reviewMode；
- Critical/High 不合并；达到最大修复次数创建人工审批。

真实 DeepSeek 验收 findings：7 个，Critical 5，High 1。

## 三-C、Dashboard（P3-05-09）

- 三 AI 独立 metrics；
- modelRoutes 原因；
- 失败 Handoff 交接历史（checkpoint/gitHead/files/tests/unresolved）；
- Dashboard 10/10。

## 四、未完成/风险

1. **自动接管**：真实同模型 timeout 已通过；真实跨模型接管仍未执行（Codex 额度未知）；
2. **跨模型真实审查 Blocked**：Codex 额度未验证；GPT 无 Key；
3. **三模型并行 Blocked**；
4. **结构化 findings**：已落地；模型可选提供 findings，否则由 issues 规范化；
5. Dashboard 有交接历史，但完整任务分配时间线和费用对比仍可继续深化；
6. 只有 DeepSeek 是真实验收，不能标记三 AI 完整通过。

## 五、测试

```text
npm test = 72/72
dashboard = 10/10
visual = 14/14
restart = 12/12
real DeepSeek acceptance = exit 0
```

真实 AI 通过项仅限 **DeepSeek 单模型完整闭环**；Codex/GPT/跨模型/三模型验收均为 Blocked。
