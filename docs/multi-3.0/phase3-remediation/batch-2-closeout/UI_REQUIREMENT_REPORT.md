# UI-04 / UI-05 需求与 Plan 页面报告

日期：2026-12-02  
状态：**UI-04 NOT_STARTED；UI-05 IN_PROGRESS**

## UI-04 需求管理页面

未实现独立页面。  
后端已有：

- 需求创建（PlanService.createRequirement）
- 需求冻结（RequirementsService.freeze，需 BOSS 审批）
- 变更申请/审批/新版本（RequirementsService）
- 版本差异（diff）

缺：

- 创建/查看需求的 HTTP API
- 需求历史/差异页面
- 冻结按钮/审批输入
- 变更申请页面
- 操作者/时间展示

## UI-05 Plan 页面

已有：

- `dashboard/multi3.html`
- 加载 Plan、路线图、进度
- BOSS 审批 ID 输入
- 审批按钮（POST `/approve`）
- 激活按钮
- Activate 确认

缺：

- 完整任务负责人/岗位/权限
- 预计工作量
- 验收标准/预期交付物详情
- 版本历史/差异
- 并行/依赖的可视化分组
- 审批前明确标出“不可执行”

## 结论

```text
UI-04：NOT_STARTED
UI-05：IN_PROGRESS
不能宣称页面完成
```
