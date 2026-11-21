# Dynamic Planner / Context Handoff / Review Gate（实现基础）

> 状态：已实现可运行的基础，不冒充真实 AI 拆解。
> 真实 Provider 不可用时，Planner 明确标记 `aiBacked=false`，使用 scripted 只验证调度。

## 1. Dynamic Planner

`src/core/planner.ts`：

- `scan(root)`：扫描文件、语言、package scripts、测试命令、Git 分支；
- `plan(project, goal)`：
  - 按目标行/分号/编号拆分子任务；
  - 从目标提取文件路径；没有路径时用 `src/planned-N.js` 占位并写入风险；
  - 生成 worker 任务 + integrator 任务；
  - integrator 依赖全部 worker；
  - 验收命令优先 `npm test`，否则 `node --test`；
  - 根据可用 Provider 选择 codex/deepseek/scripted，明确 `aiBacked`；
  - 失败时 `revise()` 生成 fixer 任务并加入 integrator 依赖。
- `materialize(plan, store)`：真实创建 Task 和依赖。
- API：
  - `POST /api/planner/preview`
  - `POST /api/planner/apply`

测试：

- 扫描/拆分/依赖/验收；
- `aiBacked=false` 明确标注；
- materialize 真实任务；
- revise 生成 fixer。

## 2. Context Handoff

`src/core/context-manager.ts` + `Handoff` 类型：

字段：

- 当前目标；
- 已完成工作（checkpoints + passed tests）；
- 文件修改记录（git status）；
- 测试结果；
- 未解决问题；
- 下一步计划；
- 父任务 ID；
- 真实上下文 Token 使用量；
- 检查点 ID；
- 续接任务 ID。

Token 规则：

- 只统计 Provider 返回的真实 `inputTokens/outputTokens`；
- 没有真实 usage → `status='not_tracked'`, `percent=null`；
- 有真实 usage 且配置 `MDC_CONTEXT_LIMIT_TOKENS` → 计算 percent；
- 达到 80% 且 `createContinuation=true` 才创建续接任务；
- 不估算 Token，不伪造 80%。

API：

- `GET /api/handoffs?taskId=`
- `POST /api/tasks/:id/handoff {createContinuation}`

测试：

- 无真实 usage 不创建续接；
- 8500/10000 → 85% → 创建 parentTaskId 续接任务。

## 3. Review Gate

`src/core/review.ts`：

- Reviewer 不能等于 Developer；
- 必须有测试结果且通过；
- 检查 changed files 是否超出 fileClaims；
- Review 失败自动创建 fixer 任务，dependsOn 原任务；
- 达到 maxRepairCycles 不再创建，标记 maxRepairReached；
- `canMerge` 只有 Review approved + Test passed 才 true；
- 当前 Reviewer 是确定性规则，不伪造 AI 审查；真实 Reviewer Provider 可后续接入。

API：

- `POST /api/tasks/:id/review`
- `GET /api/tasks/:id/merge-gate`

测试：

- 独立 Reviewer 通过；
- 同一 Agent 作为 Reviewer 被拒绝；
- Review 失败创建 fixer；
- 达到上限停止。

## 4. 尚未完成

- 完整的 Scheduler ↔ ReviewGate ↔ Fixer 自动循环（当前 Gate API/服务可调用，未编排成端到端流水线）。
- Planner 的语义理解仍以规则拆分为主；真实 AI 拆解需要可用 Provider。
- 真实 Reviewer AI 未接入。
- Dashboard 的 Planner/Handoff/Review UI 尚未完成。
- C2/C3 未开发。

## 5. 测试证据

- `npm test` 55/55（包含 planner/context/review/auth/conpty）。
- `docs/evidence/unit-tests-p2-security.txt`
