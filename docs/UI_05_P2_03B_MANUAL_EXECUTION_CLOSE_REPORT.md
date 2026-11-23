# UI-05-P2-03B 人工计划真实执行与运行控制收口报告

- 基线：`feature/ui-v1.5-manual-execution` @ `af1a28b`
- 分支：`feature/ui-v1.5-manual-execution-close`
- Worktree：`E:\codex\Multi-AI-Studio-ui05-manual-exec-close`
- 最终 HEAD：`94bbe1a`
- 工作区：提交后 CLEAN
- 隔离环境 + Scripted Provider；未调用真实付费模型

---

## 1. 接管基线

```text
原 Worktree：E:\codex\Multi-AI-Studio-ui05-manual-exec
原分支：feature/ui-v1.5-manual-execution
原 HEAD：af1a28b
原工作区：CLEAN
接管检查：无 Codex 并行修改
```

---

## 2. 根因分析

执行 API 本身没有“只返回 runId 不执行”的问题；上次失败有两个测试侧/环境原因：

1. 测试持有的 `StateStore` 是 API 写入前的内存快照，未重新加载，因此看不到服务端已创建的 Run/Task；
2. 测试任务的验收命令使用 `node -e`，被现有命令安全策略拒绝，任务因此 Failed，而不是 materialize 失败。

修复验证方式：

- 不再用旧内存 Store 断言，改为读取 `/api/state`；
- 使用合法 `node --test tests/smoke.test.js`；
- 真实 API 返回 runId 后，等待 Task 完成，并验证 Run/Task 关联。

---

## 3. 已验证的真实链路

```text
POST /api/manual/plans
→ approve plan
→ approve task
→ POST /api/manual/plans/:id/execute
→ OrchestrationService.create
→ planTransform
→ materialize edited Task
→ Scheduler
→ AgentRuntime
→ Scripted Worker
→ Task Completed
```

专项测试：

```text
tests/ui05-manual-execution.test.ts
```

证据结果：

```text
edit title = manual edited task
task.status = Completed
task.orchestrationId = execute.runId
run.status = completed
重复 execute 返回同一 runId，idempotent=true
```

---

## 4. 当前仍未完成

### P1

- 逐任务 Agent 的真实 Worker 执行未完成专项 E2E；
- DAG A→B→C、依赖失败、并行 Worker 未完成 E2E；
- Run pause/resume/cancel 未接入人工页面；
- 单任务 pause/cancel 未接入 Scheduler；
- 计划修改后重新审批执行未完成；
- 服务重启后的执行恢复未验证。

### P2

- 执行按钮仍保持禁用，避免在运行控制未验收前暴露；
- 计划执行状态 UI 只有读状态雏形，没有完整任务进度。

---

## 5. 测试

```text
npm run build = PASS
npm test = 272/272 PASS
```

- 基线 271 项全部通过；
- 新增 1 项真实执行专项测试。

Electron 既有计划编辑/审批 E2E 通过；执行按钮尚未开放。

---

## 6. 证据

```text
docs/evidence/ui-05-p2-03b-manual-execution-close/
  full-test.txt
  manual-plan.png
  manual-approved.png
  restart.json
```

---

## 7. 结论

```text
UI-05-P2-03B = PARTIAL
UI-05-P2-03 = PARTIAL
UI-05 = PARTIAL
```

已修复并实际证明“批准计划 → 真实 Run → 编辑后 Task → Scripted Worker → Completed”的核心链路；但运行控制、DAG/并行、逐任务 Agent 执行和重启恢复仍未完成，不能标记 DONE。

本批停止，不启动 P2-04/UI-06。
