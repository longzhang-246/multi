# UI-01 Apple AI Home Report

日期：2026-11-23（Asia/Shanghai）  
分支：`feature/ui-v1.1-apple-home`  
基线：实际从 `feature/v1.2-final-closure` HEAD `d670908` 创建，未修改 main 或 T006 工作区。

## 修改文件

- `dashboard/index.html`
- `dashboard/style.css`
- `dashboard/app.js`
- `docs/UI_DESIGN_SPEC_V1.1.md`
- `docs/evidence/ui01-home-electron.png`
- `docs/evidence/ui01-window-state.json`

## 设计系统与首页

- 建立统一 Apple glass 视觉层，包含浅灰蓝背景、蓝紫强调色、半透明卡片、圆角、柔和阴影和统一 Hero 样式。
- 首页新增 Multi-AI Studio 品牌区、AI Autonomous Development Studio 副标题、中文品牌主张和轻量 AI 光球。
- 首页新增自然语言任务输入区。`开始创建任务` 会复用现有 `/api/orchestrator/runs` 真实任务创建接口，不新增后端调度框架。
- 左侧导航改为普通用户语言，保留现有专业开发工作区、Provider、证据、日志和工程规则入口。
- 原有 AI Mesh、真实任务中心、模型矩阵、工作区、Git Diff、代码预览和测试区域继续保留。
- AI 光球为品牌装饰，不代表真实运行状态。真实 AI 状态仍读取现有 Store/API。
- 动画使用低频呼吸效果，并保留 `prefers-reduced-motion` 处理。

## Electron 验收证据

- `npm run desktop:capture` 实际启动成功，Supervisor 输出 `http://127.0.0.1:51904`。
- 首页截图：[ui01-home-electron.png](docs/evidence/ui01-home-electron.png)
- Electron 窗口状态：[ui01-window-state.json](docs/evidence/ui01-window-state.json)
- 截图检查确认品牌 Hero、任务输入、AI 光球、四模型区域和现有专业工作区同屏可见。

## 回归结果

- `TEST_PASS`：`npm run build`
- `TEST_PASS`：`npm test`，`244/244 PASS`，`0 failed`
- `REAL_PASS`：Electron 实际启动和截图捕获。
- `PARTIAL`：本次没有在有可用项目数据的桌面会话中提交真实任务，因此任务输入按钮的服务器端成功响应未做端到端交互录屏。代码已接入既有真实接口，未伪造成功状态。
- `NOT_RUN`：Edge 验收按任务要求不执行。

## 保留功能

本批只改 Dashboard 首页结构和视觉层，未修改预算、Provider、Fallback、上下文阈值、Worker、Reviewer、Fixer、Orchestrator、Scheduler 或 T006 核心逻辑。原有专业入口和真实 API 继续保留。

## 后续

UI-02 可继续处理首页数据态的更细致主题切换和有真实项目数据的任务交互验收。本批停止于 UI-01。
