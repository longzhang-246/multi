# P3-14-02-R4 架构审计

## 基线

```text
HEAD = d27a90c
branch = p3-14-02-r4
```

## 现有链路

```text
Scheduler
→ deterministic ReviewGate
→ Consensus (enabled)
→ Final Reviewer
→ Integrator
```

## 关键问题

原 `integrate()`：

- 只接受所有 leaf 任务；
- 任一 leaf 未通过 `canMerge` 直接返回；
- 因此任务 1 Blocked 时任务 2 永远不能集成。

原 `finalReview()`：

- 总是选择最后一个 Completed task；
- 使用所有已完成任务的 diff；
- 没有 task scope；
- 任务 2 的 Final 会被任务 1 的密码污染。

## 修改

### `finalReview(..., scopeTaskIds)`

- 只对指定 task 集合审查；
- diff/test 只取该集合；
- Final Reviewer 必须独立于该 task 的 Developer；
- 若主 Reviewer 与 Developer 相同，从 `aiReviewers` 选择其他 Provider。

### `integrate(..., scopeTaskIds)`

- 只合并指定安全 task；
- 只检查该子集的未完成任务；
- 集成测试使用该 task 的 acceptance，而不是全项目测试；
- 生成 task 级 integration task/commit。

### `integrateSafeTasks`

只有 `MDC_REVIEW_CONSENSUS=enabled` 时：

- 筛选 Completed、ReviewGate `canMerge`、依赖全部 Completed 的任务；
- 对每个任务独立 Final；
- Final 通过后独立 Integrator；
- 保存 `taskIntegrations`。

## DAG

- 有 `dependsOn` 的任务必须依赖全部 Completed 才进入 safe 集合；
- 无依赖任务可以独立集成；
- 一个 Blocked task 不取消其他任务。

## 默认路径

未启用 Consensus 时不执行 `integrateSafeTasks`，旧全局集成路径保持不变。

## 已知限制

- TaskStatus 状态机禁止 `Completed → Blocked`，因此任务 1 的 Task 状态仍是 Completed，但其 Review/Consensus 是 Blocked、无集成 commit；
- 全局 `report.ok` 仍为 false；
- 全局 integration 不产生 commit；
- task-level commit 只包含安全任务文件。
