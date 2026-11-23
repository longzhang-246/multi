# UI-02 项目与任务管理中心

- 基线 `903497b`，位于 `feature/ui-v1.1-apple-home`
- 交付分支 `feature/ui-v1.2-project-task-management`
- 独立 Worktree `E:/codex/Multi-AI-Studio-ui02`
- 交付 HEAD 为包含本报告的提交。最终工作区检查见交付消息。

## 实现

「我的项目」提供项目卡片、描述、归档状态、最近活动时间和最近开发任务。支持新建、搜索、按最近更新或名称排序、查看详情、查看项目任务和打开工作区。新项目创建在应用管理的数据目录下。没有项目时显示新建入口。

「开发任务」提供全部、正在开发、等待处理、已完成和失败视图，可按项目和关键词筛选。列表支持加载、空数据、失败重试和分页。详情包含七步时间线、当前阶段、下一步、待审批、问题和交付结果。技术字段收在默认折叠的「高级详情」中，包括 RunId、TaskId、WorkerId、Provider、Token、Cost、项目 Git Diff 和任务日志。

需求与计划共享后端 Planner 记录。编排阶段从原始事件读取，测试取本任务最近一次真实结果，修复关联原任务的 Fixer 记录。旧任务缺少证据时显示「暂无阶段记录」，无金额显示「未知」。

## API 与文件

既有 `/api/state` 保持 10 项项目、100 项任务的首页快照。管理中心新增 `GET /api/projects`、`POST /api/projects`、`GET /api/projects/:id`、`GET /api/tasks`、`GET /api/tasks/:id`，复用 StateStore 和 Dashboard 认证。列表默认每页 12 条，服务端上限 50 条。项目 Git Diff 继续调用 `GET /api/projects/:id/diff`。创建接口只接收名称和描述，Git 仓库路径由服务端生成。

| 文件 | 用途 |
| --- | --- |
| `dashboard/index.html`、`dashboard/management.js`、`dashboard/management.css` | 页面、任务时间线、筛选分页和深浅色样式 |
| `dashboard/command.js` | 将选定项目交给已有开发工作区，包括超出首页快照的项目 |
| `src/server.ts`、`src/management.ts`、`src/core/auth.ts`、`src/core/types.ts` | 管理接口、Store 查询、访问权限及可选项目描述 |
| `scripts/ui-02-management-check.js`、`tests/management-http.test.ts` | Electron 验收和分页、认证、项目创建回归 |

## Electron 验收

使用 Electron 33.4.11、独立配置目录、临时 Git 项目和 Scripted-only Node 服务。截图来自实际窗口，外窗尺寸见下表。CDP 派发了导航、输入和按钮事件，并用原生选择控件的 change 事件切换项目和排序。网络失败用 CDP 中断列表请求，恢复网络后点击重试。

| 窗口 | 项目浅色 | 项目深色 | 任务浅色 | 任务深色 |
| --- | --- | --- | --- | --- |
| 1280×800 | [截图](evidence/ui-02-management/projects-light-1280x800.png) | [截图](evidence/ui-02-management/projects-dark-1280x800.png) | [截图](evidence/ui-02-management/tasks-light-1280x800.png) | [截图](evidence/ui-02-management/tasks-dark-1280x800.png) |
| 1440×900 | [截图](evidence/ui-02-management/projects-light-1440x900.png) | [截图](evidence/ui-02-management/projects-dark-1440x900.png) | [截图](evidence/ui-02-management/tasks-light-1440x900.png) | [截图](evidence/ui-02-management/tasks-dark-1440x900.png) |
| 1920×1080 | [截图](evidence/ui-02-management/projects-light-1920x1080.png) | [截图](evidence/ui-02-management/projects-dark-1920x1080.png) | [截图](evidence/ui-02-management/tasks-light-1920x1080.png) | [截图](evidence/ui-02-management/tasks-dark-1920x1080.png) |

- 实际创建项目 `prj_73c9b76ee69a46f6`，重新请求列表确认描述写入 Store。搜索、名称排序和详情入口通过。
- 从首页触发 Scripted Run `orun_495528df27b54c15`，任务 `task_138b4f3a4cc54294` 出现在已完成列表。项目和状态筛选、关键词、详情、真实 Git Diff 及打开对应项目均通过。
- 初始任务空状态、无匹配结果、列表网络失败及重试通过。12 张列表截图的页面和主要区域均通过横向溢出检查。
- [任务详情](evidence/ui-02-management/task-detail.png) · [高级详情和 Git Diff](evidence/ui-02-management/task-advanced.png) · [交互、窗口和请求记录](evidence/ui-02-management/interaction.json)

## 回归

- `npm run build` 通过。
- 最终 `npm test` 245/245 通过，包含原有 244 项和新增管理 API 用例。[测试汇总](evidence/ui-02-management/npm-test-summary.txt)
- UI-01 Electron 最终交互脚本在本分支复跑通过。
- 新增 API 用例验证 Dashboard 认证、非法表单拒绝、项目创建与持久化、125 条任务分页、状态筛选和详情 404。
- 首轮新增用例使用了低于现有认证最小长度的测试令牌，已改用随机 32 字节令牌。该轮既有 R17 用例遇到 Windows 临时锁 `EPERM`。没有调整任何测试阈值。

## 未完成事项与 UI-03 建议

本批没有接入正式用户数据或付费 Provider。Electron 验收覆盖已完成任务和错误界面；审批等待与实际修复分支以现有后端字段读取，未在本批 Electron 中单独触发。技术详情展示现有项目级 Git Diff，历史任务上的独立交付快照可留待后续设计。

UI-03 可考虑让客户直接预览和下载交付成果，并从任务详情进入已有审批入口。
