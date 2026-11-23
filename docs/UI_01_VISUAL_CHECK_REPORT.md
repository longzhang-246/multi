# UI-01 Visual Check Report

日期：2026-11-23（Asia/Shanghai）  
分支：`feature/ui-v1.1-apple-home`  
HEAD：`4975b5d`  
工作区：CLEAN（验收前）

## 截图证据

- `REAL_PASS`：Electron 默认运行窗口完整截图，包含左侧导航、Hero、任务输入和主要内容区域。[electron-default-full.png](docs/evidence/ui-01-visual-check/electron-default-full.png)
- `REAL_PASS`：Electron 窗口状态证据。[electron-window-state.json](docs/evidence/ui-01-visual-check/electron-window-state.json)
- `NOT_RUN`：独立浅色主题截图。当前 UI 没有可用的主题切换控件，也没有通过 Electron 运行参数进入独立浅色主题。
- `NOT_RUN`：独立深色主题截图。当前截图是默认运行态，不能把同一截图重复冒充深色主题证据。

## 视觉检查

- `PASS`：首页具有蓝紫渐变、玻璃卡片、圆角和柔和阴影，具备 Apple glass 与 AI 科技感的组合。
- `PASS`：AI 光球精致且作为品牌装饰，不冒充真实运行状态。
- `PASS`：任务输入框位于 Hero 核心区域，视觉层级清晰。
- `PASS`：左侧导航、卡片和主要内容区域在 Electron 截图中可见，未发现横向溢出。
- `PARTIAL`：当前截图显示 Hero 偏浅、下方专业工作区偏深，整体主题层次不完全统一。
- `NOT_RUN`：1280×800、1440×900、1920×1080 三种尺寸未分别捕获。

## 实际交互检查

- `PARTIAL`：任务输入按钮代码已连接现有 `/api/orchestrator/runs` 接口，但本次没有可用项目数据的 Electron 会话，未提交真实任务请求。
- `PASS`：AI 状态区域使用现有 Store/API 渲染逻辑，空状态显示为等待/暂无数据，不制造进度。
- `PASS`：现有导航锚点、专业开发工作区、任务中心、AI Mesh、Git Diff 和代码预览入口保留。
- `NOT_RUN`：项目选择、待处理事项和主题切换未在有真实项目数据的桌面会话中操作验证。

## 问题清单

- `P1`：主题切换未提供可操作控件，无法分别验收浅色和深色主题。建议下一次 UI 修复增加跟随系统/浅色/深色入口，并保持现有页面功能不变。
- `P1`：任务输入真实提交尚未在 Electron 有项目数据的会话中验证。
- `P2`：Hero 浅色玻璃层与下方深色专业工作区视觉主题不完全统一。
- `P2`：三种目标分辨率没有分别捕获和检查。
- `P3`：截图中的低活跃数据态仍有较多技术型英文标签，可在后续普通模式中进一步收敛。
- `P0`：未发现。

## 回归结果

- `TEST_PASS`：已有 `npm run build`。
- `TEST_PASS`：已有 `npm test`，`244/244 PASS`。
- `REAL_PASS`：Electron 已实际启动并捕获默认运行窗口。
- `NOT_RUN`：本次视觉复核未修改代码，因此没有新增 Commit。

## 最终结论

`PARTIAL`。默认 Electron 首页视觉证据通过，核心 Hero、任务输入、AI 光球、导航和主要内容区域可见。浅色/深色主题、三种分辨率和真实任务提交仍缺少独立 Electron 证据。未修改 T003、T006、main 或核心后端，也未开始 UI-02。
