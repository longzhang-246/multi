# UI-01 Electron 最终交互验收

验收状态 **DONE**。分支为 `feature/ui-v1.1-apple-home`，本批从 `a5d1c05` 开始，交付版本为包含本报告的提交。

## 隔离环境

使用项目安装的 Electron 33.4.11 打开实际首页。测试程序用 CDP 派发键盘和鼠标事件、记录浏览器请求，并直接捕获 Electron 页面。Node 子进程运行现有 HTTP 服务，使用本次新建的临时 Git 项目、StateStore、运行日志和工作树。Electron 的 `userData` 和 `sessionData` 指向同一临时根目录下的独立配置目录。正式项目和正式数据库未用于本次验收。

后端测试入口显式启用 Scripted-only 模式。服务跳过真实 Provider 的健康探测，拒绝并记录真实 Provider、AI Planner、AI Reviewer 和非空 Fallback 请求，封闭其他写入口。任务创建统一使用规则 Planner、确定性 Reviewer 和锁定的 Scripted 执行器。成功请求只携带目标和项目 ID；测试成功与环境变量或前端测试模式无关。四种真实 Provider 的拒绝证据和两个额外拒绝探测保存在请求记录及后端事件中。本次验收没有调用付费 Provider。

## 实际交互

| 检查 | 结果 | 实测 |
| --- | --- | --- |
| Electron 打开首页、选择项目、输入需求 | PASS | 可见的 1440×900 窗口，从备用项目切换到 `prj_de6ed7d5a8b7452b`，输入「修改 app.js，使其导出数值 2」。 |
| 点击创建 | PASS | Electron 发出 `POST /api/orchestrator/runs`，收到 HTTP 202 和 `orun_f20fe4f9f2ab4150`。 |
| 后端建档与前端显示 | PASS | 开发 Task `task_90ca71881ee24087`，集成 Task `task_16e64a8e62524fad`。开发和集成测试退出码均为 0，首页显示「修改 app.js，使其导出数值 2 · completed · finish」。 |
| 快速双击 | PASS | 同一次提交派发两次鼠标点击，浏览器只发出一个创建请求，服务只保留一个 Run。 |
| 接口失败 | PASS | 点击后，CDP 将该次请求发送到同一真实接口，并将项目 ID 改为不存在的测试 ID。后端实际返回 HTTP 404，Electron 显示「创建失败: 项目不存在」，Run 数量仍为 1。 |
| Scripted-only 强制保护 | PASS | DeepSeek、OpenAI、Qwen、Codex、AI Planner 和外部 Fallback 探测均返回 403 并留下审计事件。 |

- [选择项目与输入目标](evidence/ui-01-final-interaction/01-project-and-goal.png)
- [创建后的实际首页状态](evidence/ui-01-final-interaction/02-created-run.png)
- [真实后端 404 的中文提示](evidence/ui-01-final-interaction/03-server-error.png)
- [Electron 窗口、请求响应与后端 Run/Task](evidence/ui-01-final-interaction/interaction.json)
- [后端事件、审计、测试退出码](evidence/ui-01-final-interaction/backend-events.jsonl)

修复了首页按钮未随请求禁用的问题。首页现在从现有 Run 响应和事件更新任务名称、状态和阶段。主题持久化延用[上次 Electron 重启证据](UI_01_FINAL_CLOSURE_REPORT.md)。

## 此前 Qwen 请求核查

历史 UI Run `orun_3577d27c0ee140ba` 在调度前因多个任务无依赖地声明同一文件而失败。原始 Store 的执行 Run 列表为空，未发现对应 Worker 执行记录。可核对的 Qwen 调用来自 Planner，用量关联内部编排 ID `orch_74974087c12c437d`。

| 记录 | 原始值 |
| --- | --- |
| Provider / Model / 用途 | Qwen / `qwen-max` / `ai-planner` |
| Usage | 1 次，输入 262，输出 510，合计 772 tokens，`actual` |
| 本地 requestId | `orch_74974087c12c437d:planner` |
| 本地 attemptId | `orch_74974087c12c437d:planner:1` |
| Provider 上游请求 ID | 未找到可核对记录 |
| 实际费用 | **UNKNOWN**。原始 Usage 无金额，未取得可核验的账单明细。 |

保存了[原始事件副本](evidence/ui-01-final-interaction/historical-qwen-events.jsonl)及[原始 Store 相关字段摘录](evidence/ui-01-final-interaction/historical-qwen-state-excerpt.json)。历史源文件保留。

## 回归与复现

- `npm run build` 通过。
- `npm test` 244/244 通过。[测试汇总](evidence/ui-01-final-interaction/npm-test-summary.txt)
- 工作区在交付提交后核对为 CLEAN。

在已安装依赖的工作区，从 PowerShell 运行以下命令可重做隔离验收。建议为每次复跑选择新的证据目录。

```powershell
npm run build
$env:MDC_UI01_NODE = (Get-Command node).Source
Start-Process -FilePath .\node_modules\electron\dist\electron.exe -ArgumentList 'scripts/ui-01-final-interaction.js','docs/evidence/ui-01-local-rerun' -Wait
```
