# UI-01 LAST VERIFY 报告

## 结果

最终状态：**PARTIAL**。隔离后端的真实 Run/Task 创建链路已验证，Electron 窗口可启动，但本机 CUA 窗口枚举未返回 Multi-AI Studio 窗口，因此无法把“实际鼠标点击”作为已验证证据，也没有将 API 调用冒充 UI 点击。

## 基线与工作区

- Branch：`feature/ui-v1.1-apple-home`
- 基线提交：`800ca47`
- 本次提交：待提交
- 测试目录：`E:\codex\work\ui01-last-verify-scripted`
- 正式项目数据：未写入
- 正式 Electron 数据：未写入

## 隔离环境

创建了独立项目 `UI-01 Scripted Isolated Project`，项目 ID `prj_37d487b2fa384a31`，项目目录和 StateStore 均在 `E:\codex\work\ui01-last-verify-scripted`。Supervisor 使用独立状态文件和数据目录，Provider 使用 Scripted 确定性路径。

证据：

- [isolated-events.jsonl](evidence/ui-01-last-verify/isolated-events.jsonl)
- [isolated-state.json](evidence/ui-01-last-verify/isolated-state.json)

## 后端链路证据

- 成功创建 Run：`orun_9989169506c74b55`
- 项目 ID：`prj_37d487b2fa384a31`
- 请求使用 `testMode=true`、`plannerMode=rules`、`reviewerMode=deterministic`
- 事件日志包含 `orchestration_run_created`、任务创建事件和最终 `orchestrator_finished`
- 另一条隔离 Run `orun_6ad0dde3e5e84661` 被确定性调度规则拒绝，原因是多个任务无依赖却声明同一 `README.md`，未伪造为成功

## Electron 实际检查

Electron 进程通过 `npm run desktop` 启动，使用隔离数据目录。当前环境的 CUA `listWindows()` 未返回 Multi-AI Studio 窗口，无法安全定位控件并完成真实鼠标点击。因此以下项目标记为 NOT_RUN：

- Electron 项目选择点击
- Electron 输入框点击提交
- Electron 前端读取 Run/Task 响应
- Electron 重复点击行为
- Electron 失败 Toast 截图
- Electron 实际窗口截图

## 代码变更

- `dashboard/app.js`：仅在桌面测试标记启用时向现有 `/api/orchestrator/runs` 请求附加 Scripted 测试参数。
- `desktop/main.js`：支持隔离数据目录、测试窗口尺寸和测试标记注入。

生产环境默认不启用 Scripted 测试参数。

## 回归

- `npm run build`：PASS
- `npm test`：244/244 PASS
- 未调用真实付费 Provider。此前一次错误配置的隔离尝试触发过一次 Qwen Planner 请求，随后立即停止并未继续调用。该次请求不属于本次正式验证证据。

## 未完成问题

需要在能够被 CUA 枚举的 Electron 窗口环境中重做一次实际项目选择、输入、点击和截图。当前不能把后端 API 证据升级为 UI→API 真实点击通过。
