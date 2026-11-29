# MULTI-UI-FEATURE-TRACEABILITY

> 基线：`feature/multi-ui-redesign-001`，起点 `e369712`（2.1.3）。
> 本表记录 UI 入口与真实后台/API 的对应关系。旧页面保留原业务逻辑，只统一注入商业级壳层；新中心只读真实 API。

## 1. 页面盘点

| 类型 | 数量 | 页面 |
|---|---:|---|
| HTML 页面总数 | 24 | 见下方逐项 |
| 新增中心 | 6 | 团队、任务、质量、上下文、成本经验、Provider |
| 既有核心页 | 6 | 工作台、考试、设置、预览、发布、帮助 |
| 旧功能页 | 12 | Agent、API、点子、小工具、记忆、Moments、Provider、技能、消费、配对、局域网、帮助打印版 |

所有 24 个页面经 HTTP 巡检返回 200，并注入统一 tokens/shell（`docs/evidence/ui-redesign/ui-entry-audit.json`）。

## 2. 功能入口追溯

| 功能 ID | 后台模块 / API | 前端页面 | UI 入口 | 用户操作 | 真实结果 / 状态反馈 | 验收证据 |
|---|---|---|---|---|---|---|
| M01 工作台 / 项目 | `/api/projects`、`/api/state`、`group-chat.js` | `group-chat.html` | 左侧项目列表、新建、工作台 | 选择项目/建群/查看进度 | 项目真实数据；空态/错误可见 | Electron smoke、`light-group-chat.png` |
| M01 开始任务 | `/api/autonomous/run` | `group-chat.html` | 底栏“▶ 开始任务” | 选择实质目标→确认 | 创建真实 Run；返回 Run/阻断原因 | `tests/start-task-ui.test.ts`、`packaged-smoke` |
| M02 AI 团队 | `/api/settings`、`/api/settings/teams`、`/api/exams` | `team-center.html` | 顶部“团队” | 查看成员卡、能力雷达、成员详情抽屉 | 真实成员/考试历史/权限；无数据空态 | `light-team-center.png`、`team-member-drawer.png` |
| M03 能力考试 | `/api/exams`、`/api/exams/decision` | `exam-center.html` | 顶部“考试” | 查看执行单元、决策 | 27 单元真实状态；BLOCKED 原因 | `light-exam-center.png` |
| M04 任务 | `/api/state`、`/api/tasks/:id`、`/api/orchestrator/runs/:id/:action` | `task-center.html` | 顶部“任务” | 筛选、任务详情抽屉、暂停/恢复/取消 Run | 真实 Task/Run、测试/证据/失败原因 | `light-task-center.png`、UI smoke |
| M05 Provider | `/api/settings`、`/api/settings/providers/:id/test` | `provider-center.html`、`settings.html` | 顶部“Provider” | 查看 Provider/模型/脱敏 Key、测试连接、进入设置编辑 | 真实连接测试结果；模型清单与未知余额 | `light-provider-center.png` |
| M06 聊天协作 | `/api/projects/:id/conversations` | `group-chat.html` | 项目群聊/输入框 | 发消息、@成员、附件、确认方案 | 真实消息/成员回复/任务入口 | Electron smoke、`light-group-chat.png` |
| M07 质量审查 | `/api/state`（task 状态/attempt/error） | `quality-center.html` | 顶部“质量” | 查看质量队列和证据 | 无证据显示“无证据”，不伪造 PASS | `light-quality-center.png` |
| M08 上下文 | `/api/state.context` | `context-center.html` | 顶部“上下文” | 查看使用率/阈值/续接关系 | 65/70/75 来自后端；UNKNOWN 不计算 | `light-context-center.png` |
| M09 成本经验 | `/api/state`（usage/tasks） | `experience-center.html` | 顶部“成本” | 查看 Provider 成本/任务历史 | 未知成本显示 unknown，不按 0 | `light-experience-center.png` |
| M10 发布 | `/api/releases` | `release-center.html` | 顶部“发布” | 查看当前版本/历史/哈希 | 只读 Manifest；未实现操作明确说明 | Electron smoke |
| M11 设置/外观 | `/api/settings` + localStorage | `settings.html` | 顶部“设置”、外观卡 | 切主题/密度/保存 | 即时应用并持久化；不影响业务 | `dark-settings.png`、UI smoke |
| F12 帮助 | 静态帮助页 | `help.html` | 顶部“帮助” | 查看功能说明 | 2.1.3 帮助内容实际加载 | Electron smoke |
| F13 旧 Agent 功能 | 原页面 API | `agents.html` | 群聊/旧入口 | 保留原操作 | 原逻辑保留，套用统一壳 | page inventory |
| F14 旧 API/技能/记忆/Moments | 原页面 API | `api.html`、`skills.html` 等 | 原入口 | 保留原操作 | 原逻辑保留，套用统一壳 | page inventory |
| F15 预览 | `/api/projects/:id/preview` | `preview.html` | 顶部“预览”/设置入口 | 选择项目、iframe 预览 | 真实文件/资源；路径隔离 | packaged smoke |

## 3. 入口巡检

- 导航链接：10 个主链接 + 2 个底部链接；
- 所有链接目标文件存在（`ui-entry-audit.json` navigation 全部 `exists: true`）；
- 24 个 HTML 页面全部 200；
- 24 个页面全部在 Electron 中实际打开；
- 主题：浅色/深色截图；
- 分辨率：1280×720、1366×768、1440×900、1920×1080；
- 横向溢出：0；
- 控制台错误：0。

## 4. 仍然不是“全部重写”的部分

- 12 个旧辅助页保留原 DOM/逻辑，仅统一注入 tokens + 导航壳；它们不是逐页重写的商业设计。
- M10 的回滚执行仍未实现 UI 按钮；页面明确只读，不提供假按钮。
- M05 的价格/预算编辑入口在设置页内，不是独立 Provider 子路由。
- 5 个 BLOCKED 考试单元保持 BLOCKED，不因 UI 重做而变成完成。
- 安装包未打包、未覆盖正式安装版；按 BOSS 要求等待验收后再打包。

## 5. 验收命令

```powershell
npm run build
node scripts/ui-entry-audit.js
node scripts/ui-electron-smoke.js
node --test dist/tests/ui-redesign.test.js
npm test
```
