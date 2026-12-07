# UI-04 / UI-05 需求与 Plan 页面报告

日期：2026-12-02  
状态：**UI-04 IN_PROGRESS；UI-05 IN_PROGRESS**

## UI-04 已完成

页面：`dashboard/requirements.html`

真实 API：

```text
GET/POST /api/v3/projects/:id/requirements
GET /api/v3/requirements/:id
GET /api/v3/requirements/:id/versions
GET /api/v3/requirements/:id/changes
POST /api/v3/requirements/:id/freeze
POST /api/v3/requirements/:id/changes
POST /api/v3/changes/:id/approve
```

页面功能：

- 创建原始需求
- 需求列表/详情
- 版本列表
- 变更列表
- 冻结表单（版本 ID/内容/审批 ID）
- 变更申请/审批

测试：

```text
batch2-requirements.test PASS
batch2-ui.test PASS（页面）
```

## UI-04 未完成

- 大脑整理建议没有真实 AI。
- 原始需求与整理后需求的可视化差异未做。
- 审批 ID 需要用户手动输入；没有 BOSS 审批列表选择。
- 页面没有截图证据。

## UI-05 已有

- Plan 加载/路线图/进度
- BOSS 审批 ID + 审批按钮
- 激活按钮
- 任务 DAG 列表

## UI-05 未完成

- 负责人岗位/权限
- 预计工作量详情
- 验收标准/交付物详情
- 版本历史/差异
- 并行/依赖分组
- 审批前不可执行状态提示

## 结论

```text
UI-04：IN_PROGRESS
UI-05：IN_PROGRESS
页面已接真实 API，但功能未完整
```
