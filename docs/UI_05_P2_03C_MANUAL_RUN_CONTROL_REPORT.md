# UI-05-P2-03C 人工 Run 运行控制与 DAG / 多 Agent 协作报告

- 基线：`feature/ui-v1.5-manual-execution-close` @ `c24a2c9`
- 分支：`feature/ui-v1.5-manual-run-control`
- Worktree：`E:\codex\Multi-AI-Studio-ui05-manual-exec-close`
- 最终 HEAD：提交后记录
- 工作区：提交后 CLEAN
- 隔离环境 + Scripted Provider；未调用真实付费模型

---

## 1. 根因

P2-03B 的“Run/Task 不存在”是测试侧双重问题：

1. 测试持有 API 写入前的旧 StateStore 内存快照，未重新加载；
2. 验收命令使用 `node -e`，被现有命令安全策略拒绝。

执行 API 本身能创建 Run 并 materialize Task。改用 `/api/state` + 合法 `node --test` 后已实测通过。

---

## 2. 本批已完成

- 修复并验证真实执行链：
  - approved plan；
  - approve task；
  - POST execute；
  - OrchestrationService/planTransform；
  - 编辑后的 Task materialize；
  - Scripted Worker 执行；
  - Task Completed / Run completed；
- 计划任务 materialize 保留 Agent/Provider/Model/权限/优先级；
- 已指定的 Agent 不被全局 selector 覆盖；
- 执行按钮开放；
- 人工协作页增加 Run 暂停/恢复/取消按钮，调用真实
  `/api/orchestrator/runs/:id/(pause|resume|cancel)`；
- 页面读取真实 `/workspace` Run/Task 状态。

---

## 3. 真实执行证据

`tests/ui05-manual-execution.test.ts`：

```text
task title = manual edited task
task.status = Completed
task.orchestrationId = execute.runId
run.status = completed
duplicate execute → 同一 runId，idempotent=true
```

这证明 P2-03B 的核心缺口已修复，而不是只返回 runId。

---

## 4. 仍未完成 / PARTIAL

### P1

- 逐任务 Agent 的真实 Worker 记录 E2E（当前只验证 Task 字段与选择逻辑）；
- DAG A/B→C→D→E 真实顺序、依赖失败阻断、并行 Worker E2E；
- Run 暂停/恢复/取消专项 E2E；按钮已接入但未完成真实运行中验证；
- 单任务暂停/取消：Scheduler 具备 cancel，但没有任务级 pause/cancel API 与 UI 完整闭环；
- 计划修改后重新审批执行；
- 服务进程重启后的 Run 恢复；
- 四个综合场景（四 Agent 应用、暂停恢复、Fixer 闭环、取消隔离）未完成。

### P2

- 执行进度 UI 仅基础任务列表；
- 没有 Worker ID/Agent 对照的完整证据；
- 没有 Checkpoint 暂停证据。

---

## 5. 回归

```text
npm run build = PASS
npm test = 272/272 PASS
npm run ui05:test = PASS
Electron 人工协作计划编辑/审批 E2E = PASS
```

预算、Agent 权限、Fallback、Integrator、65/70/75、自动模式等既有测试全部通过。

---

## 6. Electron

```text
docs/evidence/ui-05-p2-03c-manual-run-control/
  manual-execute-enabled.png
  manual-approved.png
  full-test.txt
  ui05-test.log
```

![执行按钮已开放](E:/codex/Multi-AI-Studio-ui05-manual-exec-close/docs/evidence/ui-05-p2-03c-manual-run-control/manual-execute-enabled.png)

执行按钮已开放，但没有用 UI 执行未通过 DAG/控制验收的计划，避免伪造运行状态。

---

## 7. 结论

```text
UI-05-P2-03C = PARTIAL
UI-05-P2-03 = PARTIAL
UI-05 = PARTIAL
```

真实 Run/Task materialize 已闭环；但 DAG/多 Agent/运行控制/重启恢复尚未完成，不能标记 DONE。

本批停止，不启动 P2-04/UI-06。
