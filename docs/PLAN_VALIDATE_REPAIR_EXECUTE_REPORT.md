# PLAN VALIDATE REPAIR EXECUTE REPORT

- 任务：Multi-AI Studio 2.0｜规划到开发自动启动闭环专项修复
- 执行状态：**PARTIAL（核心链路已真实通过；AI Planner 定向修复尚未接入真实付费模型）**
- 源码 Worktree：`E:\codex\Multi-AI-Studio-self-heal-01`
- 分支：`feature/core-arch-self-heal-01`
- 基线提交：`63e90114718a92f0c4f4d699c564b23936d539c8`
- 安装版：未修改
- 真实付费 API：未调用

---

## 1. 当前真实调用链

```text
Dashboard 发布目标
→ POST /api/autonomous/run
→ AutonomousOrchestrator.run
→ Planner（QwenCommander / DeepSeekPlanner / DynamicPlanner）
→ planTransform
→ repairAndValidatePlan（新增）
→ 确定性补齐 + 严格复检
→ Planner.materialize
→ Scheduler
→ AgentRuntime
→ Provider（离线测试使用 scripted）
→ Workspace / Git Worktree
→ Acceptance / Review
→ Integrator
→ 实际文件
```

### 关键源码

| 环节 | 文件/函数 |
|---|---|
| 入口 | `src/server.ts` `/api/autonomous/run` |
| Orchestrator | `src/core/orchestrator.ts` `AutonomousOrchestrator.run` |
| planner 输出 | `src/core/planner.ts` `DevelopmentPlan` / `PlannedTask` |
| AI Planner | `src/core/ai-planner.ts`、`src/core/supervisor/qwen-commander.ts` |
| 计划校验/修复 | `src/core/plan-validator.ts`（新增） |
| Task 创建 | `src/core/planner.ts` `materialize` |
| 调度 | `src/core/scheduler.ts` `Scheduler.run` |
| Worker | `src/core/agent-runtime.ts` `AgentRuntime.execute` |
| 工作区 | `src/core/workspace.ts` `createTaskWorktree` |
| 测试/验收 | `src/core/orchestrator.ts` `runReviewLoop`、`test-runner.ts` |
| 集成 | `src/core/orchestrator.ts` `integrate` |

## 2. 确认的根因

1. `/api/autonomous/run` 直接把 Planner 输出交给 Orchestrator。
2. Planner 输出的 `DevelopmentPlan` 没有统一强制校验。
3. `server.ts` 的 `validateDispatchDependencies`/`validateVideoDispatch` 只覆盖局部规则。
4. 计划缺验收标准/交付文件时没有结构化补齐，直接进入 materialize 或失败。
5. 现有 Orchestrator 有 `planTransform`，但没有用于计划校验/修复。
6. UI 使用 `/autonomous/run` 提交任务，因此问题会直接表现为“计划不完整/任务不启动”。

## 3. 本次代码修改

### 新增 `src/core/plan-validator.ts`

- `validateExecutionPlan(plan)`：
  - 检查 goal
  - 任务非空
  - key 唯一
  - title/description
  - fileClaims（交付物）
  - acceptance（可执行验收）
  - dependsOn 引用
  - DAG 循环
  - 返回结构化 `PlanIssue`：
    `errorCode/severity/fieldPath/taskId/description/expected/actual/repairHint/autoRepairable`

- `repairExecutionPlan(plan)`：
  - 补任务
  - 规范 key
  - 补交付文件
  - HTML 目标修正为 `index.html`
  - 补验收标准
  - 删除无效依赖
  - 断开循环
  - 同一文件无依赖任务补顺序依赖
  - 保留已经正确的内容

- `repairAndValidatePlan(plan)`：
  - 修复后强制复检
  - 仍有错误时抛出 `PlanValidationError`

### 修改 `src/server.ts`

- `/api/autonomous/run` 接入：
  ```ts
  planTransform: (plan) => repairAndValidatePlan(plan).plan
  ```
- 计划无法修复时返回：
  ```json
  {
    "errorCode": "PLAN_INVALID",
    "issues": [...]
  }
  ```
- 仅测试模式接收 `payloads`，生产不注入。

### 新增测试 `tests/plan-validator.test.ts`

- 缺验收标准 → 自动补齐 → 复检通过
- 缺交付文件 → 自动补齐
- 无效依赖/循环 → 修正
- 空任务 → 补建任务
- 端到端离线：
  ```text
  目标
  → 规则计划
  → 故意删掉验收标准
  → 自动补齐
  → materialize
  → scripted Worker
  → 写 index.html
  → 实际文件存在
  ```

## 4. 实际验证证据

### 4.1 新测试

```text
node --test dist/tests/plan-validator.test.js
→ 4/4 passed
```

包括：

```text
ok 1 缺验收标准能被确定性补齐并通过复检
ok 2 缺交付文件会被补齐，缺依赖/循环会被断开
ok 3 无法修复的空任务错误会被结构化返回
ok 4 端到端离线：目标 → 计划 → 故意缺验收 → 自动补齐 → Scripted Worker → HTML 文件
```

### 4.2 现有完整回归

从仓库根目录运行全部 `dist/tests`：

```text
node --test dist/tests
→ tests 322
→ pass 322
→ fail 0
```

同时新增链路测试 4/4 通过；Scheduler/Orchestrator 定向回归 14/14 通过。

### 4.3 真实交付文件

测试生成的：

```text
docs/evidence/plan-validate-repair/index.html
```

内容为离线百分比换算器 HTML，包含：

```text
百分比换算器标题
输入框
输出区域
calc / 输入事件
```

### 4.4 Task / Run 证据

```text
docs/evidence/plan-validate-repair/orchestrator-report.json
docs/evidence/plan-validate-repair/full-regression-322-tests.log
docs/evidence/plan-validate-repair/scheduler-orchestrator-regression.log
```

报告包含：

```json
{
  "ok": true,
  "realAi": false,
  "provider": "scripted",
  "tasks": [...],
  "scheduler": [...],
  "plan": {...}
}
```

注意：`realAi=false` 是明确的离线标记，不是真实付费模型能力。

## 5. 安全边界

未做：

```text
未调用真实付费 API
未修改安装版
未修改用户数据
未删除旧功能
未替换 Scheduler
未新建第二套 AgentRuntime
未放宽 Validator
未跳过审批
```

保持：

```text
Scheduler 原实现
AgentRuntime 原实现
ReviewGate 原实现
Budget/Permission 原实现
```

## 6. 未完成项 / PARTIAL 原因

1. **AI Planner 定向修复尚未真实接入**
   - 当前完成的是确定性规则修复。
   - 规则无法修复时抛出结构化 `PLAN_INVALID`，尚未自动把 issues 重新发给 Planner 做定向补全。
   - 需要增加异步 `planTransform` 和带预算/次数上限的 Planner 修复调用。

2. **未使用真实付费 Provider 验证**
   - 按任务要求只使用 scripted 离线执行。
   - 已明确标记 `realAi=false`。

3. **UI 端到端点击未在本次自动化覆盖**
   - 代码入口与现有 dashboard `/api/autonomous/run` 调用一致，但本次测试直接验证 Orchestrator 链路和构建产物。

## 7. 结论

已真实证明：

```text
目标 → 计划 → 故意缺验收 → 自动校验发现 → 自动补齐 → 再次校验通过
→ Task materialize → Scheduler → Scripted Worker → index.html 实际文件
```

但“规则修不好时由 Planner 定向修复”尚未完成，因此状态为：

```text
PARTIAL
```

不是 DONE。
