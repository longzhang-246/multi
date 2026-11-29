# Multi-AI Studio 1.0 功能—页面—验收矩阵

- 版本：1.0
- 基线：`a975246`（接管前）
- 原则：每个可操作能力必须有页面入口；只有 API/终端不算完成
- 页面复用现有 Electron Dashboard，不重复建平行页面

| 需求/系统 | 功能 | 页面/入口 | 用户操作 | 后台/API | 状态反馈 | 权限 | 测试证据 |
|---|---|---|---|---|---|---|---|
| M01/M06 | 项目、任务、群聊工作台 | `/group-chat.html`（默认） | 建项目、群聊、派单、查看运行 | `/api/projects`, `/api/state`, `/api/orchestrator/runs` | 项目/任务/运行状态、SSE | Dashboard token | `dashboard-contract`, `orchestrator*` |
| M03-001/002/006 | AI 执行单元、成绩档案 | `/exam-center.html` | 查看 27 单元、历史、雷达 | `/api/exams` | 状态徽标、分数、历史 | 登录/只读 | `exam-center-view`, `ai-exam` |
| M03-007 | 单项复考 | `/exam-center.html` | 单维复考（管理员） | `POST /api/exams/retest` | 成功/失败提示 | admin | `qual-002-exam-center-smoke` |
| M03-008 | BOSS 允许/限制/禁止 | `/exam-center.html` BOSS 决策区 | 选决策/访问/原因并保存 | `POST /api/exams/decision` | 保存后刷新、错误提示 | 管理员 | `exam-boss-controls` |
| M03-009 | 考试中心完整 UI | `/exam-center.html` | 总览、成员、雷达、详情、历史、复考 | `/api/exams` | 卡片/表格/雷达 | 登录 | Electron smoke |
| M03-010 | 团队能力 | `/exam-center.html` 团队能力 | 查看团队聚合 | `/api/exams` `teams` | 平均分/覆盖率 | 登录 | `exam-boss-controls` |
| M04 | 组织/岗位/权限模板 | `/settings.html` | 查看团队、角色权限模板 | `/api/settings/teams`, `/api/settings/role-templates` | 保存提示 | 管理员 | `ui05-*` |
| M05/M07 | 协同调度与开发 | `/group-chat.html` | 发起开发、并行任务、暂停/恢复/取消、交接 | `/api/orchestrator/runs`, `/api/state` | 任务阶段/进度/错误 | Dashboard token | `orchestrator*`, `worker-*` |
| M08 | 测试/审查/Evidence | `/group-chat.html` 任务详情 | 查看测试、审查、Evidence、失败原因 | `/api/tasks/:id`, `/api/state` | 通过/拒绝/阻塞 | Dashboard token | `review-*`, `final-closure` |
| M09 | 实时成品预览 | `/preview.html` | 选项目、看真实 HTML/资源、刷新 | `/api/projects/:id/preview`, `/preview/...` | 文件列表、iframe、错误 | 预览 cookie | `artifact-preview` |
| M10 | 需求/记忆/上下文 | `/group-chat.html` 项目上下文 | 查看需求、历史决策、续接 | `/api/state`, `/api/projects/:id/...` | 上下文状态 | Dashboard token | `context-*` |
| M11 | 履历/成本 | `/settings.html` 成本区 | 查看 Token/费用/历史 | `/api/usage`, `/api/costs/history` | 表格/告警 | 管理员 | `cost-*` |
| M12 | 发布/版本/回滚 | `/release-center.html` | 查看 Manifest、安装包/SHA、回滚目标 | `/api/releases` | 版本/状态/SHA | 登录/只读 | `release-center` |
| M13 | 设置/安全/密钥 | `/settings.html` | 管理 Provider/Key/规则/预算 | `/api/settings/*`, `/api/rules/*` | 验证状态/错误 | 管理员 | `provider-*`, `security-*` |

## 页面导航

- 群聊/工作台 → 设置 → AI 考试中心
- 设置 → 成品预览、发布中心
- 考试中心 → 成品预览、返回设置

## 未完成 UI（必须继续补齐）

- AI 组织/岗位专页（目前复用设置页团队区）
- Evidence 独立详情页（目前复用任务详情）
- 成本/履历专页（目前复用设置页）
- 独立需求/记忆页（目前复用项目上下文）

这些不能标记 DONE；如果后续新增页面，必须更新本矩阵和页面测试。
