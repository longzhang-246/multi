# UI-05-P2-02 人工协作模式与任务计划编辑报告

- 基线：`feature/ui-v1.5-budget-settings` @ `789bb77`
- 分支：`feature/ui-v1.5-manual-collaboration`
- Worktree：`E:\codex\Multi-AI-Studio-ui05-manual`
- 最终 HEAD：`384e831`
- 工作区：提交后 CLEAN
- 隔离项目 + Scripted Provider；未调用真实付费模型

---

## 1. 修改文件

```text
src/core/manual-plans.ts          计划版本、DAG、Agent 校验、审批持久化
src/core/planner.ts               PlannedTask priority 字段
src/core/auth.ts                   /api/manual 本地访问
src/server.ts                     人工计划 REST API
dashboard/index.html              人工协作页
dashboard/manual.js               计划生成/编辑/新增/删除/审批
dashboard/manual.css              人工协作视觉
dashboard/management.js           manualCenter 路由
tests/ui05-manual-plans.test.ts   计划/DAG/版本/审批持久化测试
scripts/ui-05-manual-check.js     Electron 实际交互验收
docs/evidence/ui-05-p2-02-manual-collaboration/
```

---

## 2. 新增 API

```text
GET    /api/manual/plans
POST   /api/manual/plans
GET    /api/manual/plans/:id
PATCH  /api/manual/plans/:id
POST   /api/manual/plans/:id/approve
POST   /api/manual/plans/:id/reject
POST   /api/manual/plans/:id/tasks/:key/approve
POST   /api/manual/plans/:id/tasks/:key/reject
POST   /api/manual/plans/:id/tasks/:key/cancel
```

所有写入均做后端校验并持久化到 `data/manual-plans.json`。

---

## 3. 任务计划编辑

已实现并实际验收：

- 查看 AI 生成的全部任务；
- 修改标题、要求；
- 新增任务；
- 删除尚未执行的编辑版本任务；
- 设置优先级；
- 设置依赖；
- 修改角色/文件声明；
- 保存为新版本（v1 → v2）；
- 保留 `originalTasks` 原始 AI 计划；
- 保存修改原因和操作人；
- DAG 校验：重复 key、缺失依赖、自依赖、循环依赖均拒绝；
- 并发版本冲突：`expectedVersion` 不匹配拒绝；
- 已批准计划禁止直接修改。

截图：

```text
manual-plan-v2.png
```

---

## 4. 逐任务 Agent 分配

- Agent 下拉来自真实 `/api/settings` Agent Registry；
- 只展示 ENABLED 且测试通过的 Agent；
- 后端再次校验 Agent 存在、ENABLED、测试通过、拥有项目/文件/写入（Integrator 还需 Git/集成）权限；
- Agent 不可用/未测试/权限不足时保存失败，不静默替换；
- Agent 分配写入计划版本。

---

## 5. 审批

- 计划级批准/拒绝；
- 任务级批准/拒绝/取消；
- 修改计划后，实质变化任务回到 `pending`，原审批不会自动沿用；
- 未变化任务保留原审批；
- 审批操作人/时间/原因持久化；
- 刷新和第二个 Electron 进程后计划状态、版本、审批保持。

Electron 证据：

```text
manual-approved.png
manual-reloaded.png
restart.json
```

---

## 6. 未完成的关键能力

```text
计划执行尚未接入 Orchestrator/Scheduler
```

目前“计划审批 + 任务审批”只持久化计划状态，没有真正把批准后的计划送入 Orchestrator 执行。

未实现：

- 批准后创建 Run；
- 按编辑后的计划 materialize 任务；
- 逐任务 Agent 分配进入 Orchestrator 选择；
- 任务级启动门禁；
- 暂停/恢复整个 Run 的人工页面操作；
- 暂停单任务、取消未执行任务并反映到 Scheduler；
- 执行进度与真实 Task/Run 状态展示。

页面明确显示“计划尚未接入 Orchestrator 执行”，没有伪造运行状态。

---

## 7. Electron 验收

实际验证：

- 打开人工协作页；
- 生成 AI 计划并保存 v1；
- 编辑任务；
- 新增任务；
- 保存 v2；
- 批准计划；
- 批准单任务；
- 刷新后状态一致；
- 第二个 Electron 进程重启后 v2/approved 保持；
- 1280×800 / 1440×900 / 1920×1080；
- 浅色/深色。

截图：

```text
docs/evidence/ui-05-p2-02-manual-collaboration/
  manual-plan.png
  manual-plan-v2.png
  manual-approved.png
  manual-reloaded.png
  light/dark × 三种分辨率
  interaction.json
  restart.json
  full-test.txt
```

![人工计划 v2](E:/codex/Multi-AI-Studio-ui05-manual/docs/evidence/ui-05-p2-02-manual-collaboration/manual-plan-v2.png)

![计划批准](E:/codex/Multi-AI-Studio-ui05-manual/docs/evidence/ui-05-p2-02-manual-collaboration/manual-approved.png)

---

## 8. Build / 全量测试

```text
npm run build = PASS
npm test = 271/271 PASS
```

- 基线 267 项全部通过；
- 新增 4 项计划专项测试。

注：一次全量运行出现 `engineering-rules` 规则冲突测试偶发失败，单独重跑与第二次全量均通过；最终证据为 271/271 PASS。

---

## 9. 新发现问题

### P1

- **计划批准尚未接入执行链**：当前没有从人工计划创建 Run 的后端入口；这是 UI-05-P2-02 不能标记 DONE 的主要原因。
- **暂停/恢复/任务取消没有与 Scheduler 打通**：现有 Run pause/resume API 存在，但人工协作页没有调用，也没有任务级暂停/取消语义。

### P2

- 计划编辑器尚未提供可视化拖拽排序；当前通过依赖/优先级和保存版本控制顺序；
- 任务验收标准只读展示，未提供编辑；
- Agent 分配只在保存时验证，尚未实际进入 Orchestrator 执行。

### P3

- 版本历史展示较简，未提供 diff 视图；
- 计划列表未提供搜索/分页。

---

## 10. 未完成事项

- 计划批准 → Run 创建/启动；
- 编辑后计划 materialize；
- 逐任务 Agent 真正进入 AgentSelector；
- 人工任务门禁；
- Run/任务暂停、恢复、取消；
- 执行进度与结果；
- 真实后端 Task/Run 状态与页面联动；
- 以上完成前不得标记 UI-05-P2-02 DONE。

---

## 11. 结论

```text
UI-05-P2-02 = PARTIAL
```

计划编辑、版本、DAG、Agent 校验、计划/任务审批、持久化和 Electron 交互已通过；但“批准后真正执行”和“暂停/恢复/取消”尚未接入 Orchestrator/Scheduler，不能标记 DONE。

本批停止，不启动 P2-03/UI-06。

---

## 12. 下一项任务建议

建议下一批：

```text
UI-05-P2-03：人工计划执行接入与运行控制
```

目标：把已批准的人工计划真正送入 Orchestrator/Scheduler，并实现 Run/Task 暂停、恢复、取消和逐任务 Agent 门禁。

完整任务指令见本次交付回复。
