# MULTI-UI-REDESIGN-001 — 设计系统

## 1. 方向

Apple 式简洁 + 现代 AI 工作台：低饱和科技蓝、白色内容卡、轻阴影、克制圆角、清晰层级。避免霓虹、大面积渐变、密集小按钮。

## 2. Design Tokens

实现文件：`dashboard/ui/tokens.css`

| 类别 | Token | 浅色 | 深色 |
|---|---|---|---|
| 页面背景 | `--ui-bg` | `#f4f6fb` | `#0f141d` |
| 内容面 | `--ui-surface` | `#ffffff` | `#171e2a` |
| 次级面 | `--ui-surface-2` | `#f8fafd` | `#1c2533` |
| 正文 | `--ui-ink` | `#172033` | `#eef3fb` |
| 次正文 | `--ui-ink-2` | `#4a5a70` | `#c0cbdc` |
| 辅助文字 | `--ui-muted` | `#75839a` | `#8b9ab0` |
| 主色 | `--ui-accent` | `#2f6fed` | `#7aa2ff` |
| 成功 | `--ui-success` | `#1f9d68` | `#4ccf9b` |
| 警告 | `--ui-warning` | `#c17a25` | `#e5ad63` |
| 错误 | `--ui-danger` | `#cf4f57` | `#f07c85` |
| 圆角 | `--ui-radius` | `16px` | `16px` |
| 阴影 | `--ui-shadow` | 软灰蓝 | 深色软阴影 |

现有页面的 `--green/--ink/--line/--bg` 已映射到新 tokens，避免双套颜色系统。

## 3. 组件

共享类：`ui-page`、`ui-card`、`ui-metric`、`ui-btn`、`ui-badge`、`ui-table`、`ui-empty`、`ui-error`、`ui-loading`、`ui-progress`、`ui-kv`、`ui-member`、`ui-avatar`、`ui-bar`、`ui-row`、`ui-grid`。

覆盖组件：Modal/Drawer 沿用现有 dialog，统一圆角/遮罩/按钮；Toast 保持现有实现；输入框、Select、textarea 统一边框与 focus ring；任务卡、成员卡、Provider 卡使用同一 surface/border/shadow。

## 4. 导航

实现：`dashboard/ui/shell.js`，由服务端统一注入到所有 HTML。

固定左侧 76px 导航（≤1100px 收窄，≤760px 隐藏并保留页面内容）：

- 工作区：工作台、任务
- AI 团队：团队、考试
- 工程中心：质量、上下文、成本
- 系统：Provider、发布、设置
- 底部：预览、帮助、主题、密度

当前路径高亮；不删除原页面入口，旧功能页面仍可通过原群聊/设置入口打开。

## 5. 主题与密度

- 主题：`system | light | dark`，存储 `mdc-ui-theme`；
- 密度：`comfortable | compact`，存储 `mdc-ui-density`；
- 快捷键：`Ctrl+Shift+L` 切换主题；
- 设置页自动注入“外观与界面”卡片；
- 所有页面共享同一套主题变量。

## 6. 响应式

验收宽度：1280×720、1366×768、1440×900、1920×1080。

- 导航 76px → 66px → 隐藏；
- 页面 `max-width:1280px`，内容区自适应；
- 表格横向滚动而不撑破页面；
- 卡片网格 `auto-fit/minmax`；
- 旧页面 body 左侧留出导航空间。

## 7. 交互原则

- 按钮点击有明确 loading/disabled；
- 数据加载显示 `ui-loading`；
- 无数据显示 `ui-empty`；
- 错误显示 `ui-error` 和真实原因；
- 不伪造 PASS、不把 BLOCKED 显示为成功；
- 主题/密度即时生效并持久化。

## 8. 兼容策略

- 不修改 Task/Run 状态机、Scheduler、Provider 适配器、权限和考试评分；
- 旧页面保留原 DOM/JS，仅注入 tokens + shell；
- 新中心只读真实 API，不写业务状态（设置主题除外）；
- 新页面入口全部指向存在的真实页面。
