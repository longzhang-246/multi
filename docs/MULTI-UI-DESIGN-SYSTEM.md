# MULTI-UI-REDESIGN-002 — 设计系统

## 1. 方向

Apple 式简洁 + 现代 AI 工作台：柔和浅灰背景、白色内容面、低饱和科技蓝、轻阴影、克制圆角、清晰层级。系统只提供浅色商业主题，不再维护深色主题。

## 2. Design Tokens

实现文件：`dashboard/ui/tokens.css`

| 类别 | Token | 值 |
|---|---|---|
| 页面背景 | `--ui-bg` | `#f4f6fb` |
| 内容面 | `--ui-surface` | `#ffffff` |
| 次级面 | `--ui-surface-2` | `#f8fafd` |
| 正文 | `--ui-ink` | `#172033` |
| 次正文 | `--ui-ink-2` | `#4a5a70` |
| 辅助文字 | `--ui-muted` | `#75839a` |
| 主色 | `--ui-accent` | `#2f6fed` |
| 成功 | `--ui-success` | `#1f9d68` |
| 警告 | `--ui-warning` | `#c17a25` |
| 错误 | `--ui-danger` | `#cf4f57` |
| 圆角 | `--ui-radius` | `16px` |
| 阴影 | `--ui-shadow` | 软灰蓝 |

旧页面的 `--green/--ink/--line/--bg` 已映射到新 tokens，避免双套颜色系统。

## 3. 组件

共享类：`ui-page`、`ui-card`、`ui-metric`、`ui-btn`、`ui-badge`、`ui-table`、`ui-empty`、`ui-error`、`ui-loading`、`ui-progress`、`ui-kv`、`ui-member`、`ui-avatar`、`ui-bar`、`ui-row`、`ui-grid`、`ui-drawer`。

覆盖：Modal/Drawer、Toast、输入框、Select、textarea、任务卡、成员卡、Provider 卡统一 surface/border/shadow。

## 4. 导航

实现：`dashboard/ui/shell.js`，由服务端统一注入所有 HTML。

顶部固定导航：

- 工作区：工作台、任务
- AI 团队：团队、考试
- 工程中心：质量、上下文、成本
- 系统：Provider、发布、设置
- 右侧：预览、帮助

当前路径高亮；小屏收窄，不隐藏业务入口。

## 5. 界面密度

系统只保留浅色主题。

- 密度：`comfortable | compact`；
- 存储：`mdc-ui-density`；
- 入口：设置 → 界面密度；
- 快捷键：无；
- 不影响任何业务数据。

## 6. 响应式

验收宽度：1280×720、1366×768、1440×900、1920×1080。

- 顶部导航 62px，小屏收窄；
- 页面 `max-width:1280px`；
- 表格横向滚动；
- 卡片网格 `auto-fit/minmax`；
- 1280 下聊天头部使用短标签，群名完整。

## 7. 交互原则

- 按钮有 loading/disabled；
- 数据加载 `ui-loading`；
- 无数据 `ui-empty`；
- 错误 `ui-error` 和真实原因；
- 不伪造 PASS、不把 BLOCKED 显示为成功；
- 密度即时生效并持久化。

## 8. 兼容策略

- 不修改 Task/Run 状态机、Scheduler、Provider、权限、考试评分；
- 旧页面保留 DOM/JS，仅注入 tokens + shell；
- 新中心只读真实 API；
- 旧模块缺失 API 时明确提示，不伪造数据。
