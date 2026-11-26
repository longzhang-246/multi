# PLAN AI REPAIR FINAL REPORT

- 任务：CORE-ARCH-SELF-HEAL-02｜AI Planner 定向自动修复
- 分支：`feature/core-arch-self-heal-01`
- Worktree：`E:\codex\Multi-AI-Studio-self-heal-01`
- 基线：`2fa4289`
- 状态：**PARTIAL（AI 定向修复链路已通过离线端到端；中断恢复修复状态仍缺独立测试）**
- 真实付费 API：未调用
- 安装版：未修改

## 1. 实现的链路

```text
用户目标
→ Planner 初始计划
→ planTransform
→ repairExecutionPlan（确定性修复）
→ Validator
→ 仍有可自动修复 issues
→ AiPlanRepairer（最多 2 次）
→ 将结构化 issues + 原计划反馈给 Planner
→ mergePlanRepair（只补问题字段，不删原任务）
→ repairExecutionPlan + Validator
→ 通过
→ materialize Task
→ Scheduler
→ AgentRuntime / Scripted Worker
→ index.html
```

## 2. 新增代码

### `src/core/ai-plan-repair.ts`

- `PlanRepairPlanner`：复用现有 Planner 接口，不新建 Planner。
- `mergePlanRepair`：
  - 保留原 `goal`
  - 只修改 issue 指向的任务字段
  - 不删除原任务
  - 只补 Planner 新增任务
- `AiPlanRepairer`：
  - `maxAttempts <= 2`
  - 只把 `autoRepairable !== false` 的 issues 发给 Planner
  - 调用前执行 `authorize` 预算/权限闸门
  - 调用后记录 usage
  - 每次修复后重新跑确定性修复 + Validator
  - 失败时抛 `PlanAiRepairError`，保留原始计划、最后一次计划、所有 issues、尝试记录

### `src/server.ts`

`/api/autonomous/run` 的 `planTransform` 改为异步：

```ts
const deterministic = repairExecutionPlan(plan);
if (!deterministic.issuesAfter.length) return deterministic.plan;
return (await makeRepairer(deterministic.plan).repair(
  deterministic.plan,
  deterministic.issuesAfter,
)).plan;
```

并：

- 调用前 `BudgetManager.preflightCall` / `preflightProject`。
- 修复调用后记录 `plan_repair` usage。
- 每次尝试写 `plan_ai_repair_attempt` 事件。
- 失败写 `plan_ai_repair_failed` 事件。
- 失败返回 422，包含 issues、attempts、planId。

### `src/core/orchestrator.ts`

- `planTransform` 支持异步返回。
- 使用 `await this.options.planTransform(plan)`。

### `src/core/plan-validator.ts`

- 新增 `TASK_MISSING_PROVIDER` 校验，Provider 缺失不允许规则默认 `scripted` 掩盖。
- 新增 `TASK_ACCEPTANCE_MISMATCH`，验收文件与交付文件不一致时自动重建验收。
- 保持严格 Validator，不放宽验收标准。

## 3. 关键安全边界

- 非 `autoRepairable` issue 不交给 AI。
- 预算/权限 `authorize` 抛出时 Planner 不会被调用。
- AI 返回计划后仍必须通过原 Validator。
- 不允许修改 `goal`。
- 不允许删除原任务。
- 最多 2 次修复。
- 修复失败保留原始计划与 attempts。
- 未使用真实付费 API。
- 未修改安装版或用户数据。

## 4. 测试与证据

### 新增测试

`tests/ai-plan-repair.test.ts`：8/8 PASS

覆盖：

```text
AI 只补缺失 Provider，保留 goal/任务
第一次失败，第二次成功
连续两次失败 → PlanAiRepairError + attempts=2
Planner 删除任务 → 原任务保留
预算闸门 → Planner 不被调用
非自动修复问题 → 不交给 AI
缺验收/Provider → 仍被 Validator 拦截
端到端 AI 修复 → Worker 写出 index.html
```

### 完整回归

```text
node --test dist/tests
→ tests 330
→ pass 330
→ fail 0
```

### 证据文件

```text
docs/evidence/plan-ai-repair/ai-plan-repair-report.json
docs/evidence/plan-ai-repair/index.html
docs/evidence/plan-ai-repair/ai-plan-repair-tests.log
docs/evidence/plan-ai-repair/full-regression-330-tests.log
```

`ai-plan-repair-report.json` 中明确记录：

```text
aiCalls = 1
realAi = false
provider = scripted
```

证明 AI Planner 定向修复分支确实被调用，而不是仅走规则修复。

## 5. 测试副作用处理

完整回归会重写：

```text
docs/evidence/control-r12-platform.json
docs/evidence/control-r13-stdout.jsonl
docs/evidence/r24-lifecycle-events.jsonl
```

已确认这是测试副作用，不是源码问题。

处理方式：

1. 先把变化复制到：
   `multi-ai-2.0-audit/test-side-effects/`
2. 再恢复 HEAD 版本，避免污染本次提交。
3. 未把这些副作用混入提交。

## 6. 未覆盖项

- 未调用真实付费 Provider；按任务要求只使用 Scripted/Mock 离线执行。
- 未做真实用户数据迁移或安装版覆盖。
- **中断恢复修复状态未做进程级自动化测试**：当前会把 attempts/originalPlan/lastPlan 写入事件日志，但没有“重启后继续第 N 次 AI 修复”的恢复器。
- 权限类问题目前通过不交给 AI（autoRepairable=false）保护，但没有把“Provider 权限快照”纳入 Plan Validator 的完整能力匹配检查。
