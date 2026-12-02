# Batch 2 UI 进展报告

日期：2026-12-02

## 已完成

### UI-02 工作台

文件：`dashboard/workbench.html`

真实 API：

```text
GET /api/v3/projects
GET /api/v3/projects/:id/workbench
```

显示：

- 当前项目
- 真实进度百分比 / AT_RISK
- 完成/执行中/阻塞数
- 任务 DAG 列表
- 下一步
- 阻塞任务
- AI 成员状态
- 待 BOSS 审批
- 成品预览入口

测试：`batch2-ui.test` 通过。

### UI-03 我的项目

文件：`dashboard/projects.html`  
后端：`src/core/multi3/projects.ts`

功能：

- 创建项目
- 编辑名称/说明
- 暂停/恢复/关闭
- 列表/任务数/状态

API：

```text
GET/POST /api/v3/projects
PATCH /api/v3/projects/:id
POST /api/v3/projects/:id/actions/{pause|resume|close}
```

测试：项目创建、工作台、暂停恢复、403 非 BOSS，通过。

### UI-05 部分

`dashboard/multi3.html` 增加 BOSS 审批 ID 输入与审批按钮，调用真实 `/approve`。

## 未完成

- UI-04 需求管理页面：未开始。
- UI-05 完整 Plan 管理：无任务负责人/依赖/验收/版本对比的完整视图。
- 工作台“费用/预算”返回 `NO_REAL_BILLING_DATA`，没有真实费用。
- 成品预览只是入口，未嵌入 iframe。
- 我的成果页面未接交付/版本。
- 设置页未统一 3.0 大脑/预算。

## 结论

```text
UI-02：TESTED
UI-03：TESTED
UI-04：NOT_STARTED
UI-05：IN_PROGRESS
```
