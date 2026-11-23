# UI-05 系统设置、AI 智能体管理与新手引导 V1.0 报告

- 基线：`feature/ui-v1.4-engineering-center` @ `11b902a`
- 开发分支：`feature/ui-v1.5-settings-onboarding`
- Worktree：`E:\codex\Multi-AI-Studio-ui05`
- 最终 HEAD：`10ea2fa`
- 工作区：提交后 CLEAN
- 仅使用 Scripted Provider；未调用真实付费模型

---

## 1. 实际修改文件

```text
src/core/settings-center.ts      新增 Provider/Model/Agent/Settings 持久化中心
src/server.ts                    /api/settings 系列 API、Agent 选择器、更新检查
src/core/auth.ts                 设置 API 本地访问
src/core/orchestrator.ts         agentSelector + 动态 Agent 名称/Provider/Model
dashboard/index.html             独立设置页 + 8 步新手引导
dashboard/settings.js            设置页、Provider/Model/Agent、引导逻辑
dashboard/settings.css           设置页/引导视觉
dashboard/management.js          settingsCenter 路由
package.json                     ui05:test
tests/ui05-settings.test.ts      5 项后端测试
scripts/ui-05-settings-check.js  Electron 隔离验收
docs/evidence/ui-05-settings-onboarding/
docs/UI_05_SETTINGS_ONBOARDING_REPORT.md
```

未修改 main、Soak、T003 续接、T006 预算状态机、65/70/75 阈值、Fallback、ReviewGate、Provider 路由。

---

## 2. Provider / Model 管理

- Provider：DeepSeek、OpenAI/GPT、Qwen、Codex CLI、Scripted，支持新增、编辑、删除、启用状态；
- 一个 Provider 支持多个 Model；
- Model：名称、Model ID、角色能力、上下文上限、启用/停用、默认模型；
- 设置页展示真实模型调用记录统计来自 `/api/settings` 的 Usage/Cost Report；
- Provider 连接测试仅验证配置结构，UI 明确标注“Scripted 验证，不调用真实付费 API”。

### API Key 安全

- Windows DPAPI（CurrentUser）加密，`settings.json` 只保存密文；
- 明文不写 localStorage、不返回前端、不写日志；
- 前端只显示 `••••1234` 脱敏尾号；
- 修改 Key 使用重新加密替换；删除 Provider 有确认；
- E2E 断言 `/api/settings` 响应不包含测试 Key。

证据：

```text
providers-added.png
tests/ui05-settings.test.ts（plaintextInFile=false）
```

---

## 3. Agent 动态注册与选择

- 配置字段：ID、名称、角色、描述、能力标签、Provider、Model、系统提示词、输入/输出、工具、权限、预算、超时、并行数、自动参与；
- 生命周期：`DRAFT → VALIDATING → READY → ENABLED`，支持 `ENABLED → DISABLED`；
- 未测试或未 READY 的 Agent 无法启用；
- 测试检查：Provider/Model、能力标签、最小权限规则、预算、超时、并发、Scripted 测试任务；
- 支持复制 Agent；停用 Agent 不参与自动选择；
- `SettingsCenter.selectAgentExecution` 只返回启用且测试通过的 Agent；
- Orchestrator 新增 `agentSelector`，用选中的 Agent 名称/Provider/Model 创建 Worker；
- 测试证明：禁用默认 Worker 后，Orchestrator 使用新增的 Scripted Agent 完成任务。

证据：

```text
agents.png
interaction.json
tests/ui05-settings.test.ts
```

---

## 4. 自动 / 人工协作模式

- 设置页切换自动/人工模式，写入后端 `settings.json`；
- 人工模式提供“人工协作首选 Agent”，保存为 `manualAgentId`；
- 服务端 `/api/orchestrator/runs` 在人工模式下把首选 Agent 传给 Orchestrator；自动模式按启用、测试通过、角色和 Provider/Model 可用性选择；
- 未绕过 Reviewer、BudgetManager、上下文管理或工程缺陷门禁。

限制：

- 尚未实现逐任务修改计划、逐任务手动指定 Agent 的完整 UI；
- 因此“人工协作完整闭环”为 **PARTIAL**。

---

## 5. 预算、权限、上下文

- 预算展示真实 `/api/settings` 数据：单任务预算、每日预算、已记录消耗；不在前端另算；
- 权限配置保存在 Agent 上，包含项目/文件/Git/终端/网络/任务创建/集成；
- 最小权限规则：文件修改必须有文件读取，终端必须有文件读取，外网必须有项目读取；
- 上下文页展示 65/70/75 阈值、任务 Token、Checkpoint 数量，只读，不修改核心阈值。

限制（P1/P2）：

- **P1**：Agent 权限目前只做配置与测试校验，尚未接入 WorkerRuntime 的运行时强制拦截；
- **P2**：预算参数在 UI 中只读，未提供安全编辑入口；
- **P2**：预算/权限的高级策略没有独立审计日志页面。

---

## 6. 软件设置与更新

真实持久化：

- 主题、语言、默认项目目录、日志目录、默认开发模式、启动设置；
- 重启 Electron 后仍保持一致；
- 版本 `v0.1.0`；
- `/api/settings/update-check` 真实读取本地更新清单状态，不连接远程服务器、不伪造下载/安装；
- 界面明确显示 `PARTIAL：项目没有 Electron 自动更新器`。

限制：

- **P2**：安装更新未实现；
- **P2**：`launchAtStartup` 仅保存配置，未接入 Electron 系统启动项。

---

## 7. 新手引导

8 步：

1. 欢迎；
2. 配置 Provider；
3. 默认模型；
4. 自动/人工模式；
5. 预算和安全权限；
6. 创建第一个项目；
7. Scripted 演示；
8. 完成。

已验证：

- 首次启动自动显示；
- 每步自动保存到后端；
- 中途退出后重新打开可从第 3 步恢复；
- 可跳过、可重新打开；
- Scripted 演示真实调用 `/api/demo`，不需要 API Key；
- 完成/跳过状态持久化。

---

## 8. Electron 截图

```text
docs/evidence/ui-05-settings-onboarding/
  onboarding-step1.png
  providers.png
  providers-added.png
  agents.png
  runtime.png
  software-dark.png
  restart-settings.png
  light/dark × 1280/1440/1920
  interaction.json
  restart.json
  full-test.txt
```

![新手引导](E:/codex/Multi-AI-Studio-ui05/docs/evidence/ui-05-settings-onboarding/onboarding-step1.png)

![Provider 与脱敏 Key](E:/codex/Multi-AI-Studio-ui05/docs/evidence/ui-05-settings-onboarding/providers-added.png)

![Agent 管理](E:/codex/Multi-AI-Studio-ui05/docs/evidence/ui-05-settings-onboarding/agents.png)

![运行与预算](E:/codex/Multi-AI-Studio-ui05/docs/evidence/ui-05-settings-onboarding/runtime.png)

![软件设置](E:/codex/Multi-AI-Studio-ui05/docs/evidence/ui-05-settings-onboarding/software-dark.png)

---

## 9. Build / 测试

```text
npm run build = PASS
npm test = 252/252 PASS
npm run ui05:test = PASS
```

- 原有 247 项全部通过；
- 新增 5 项：Provider/DPAPI、多模型、Agent 生命周期、配置校验、设置/引导持久化、Orchestrator Agent 选择；
- Electron E2E 覆盖：引导完成/恢复/跳过、Provider 新增与 Key 脱敏、多模型、Agent 新建/测试/启用/停用、人工模式首选 Agent、预算/上下文、深色主题、三尺寸、第二个 Electron 进程持久化。

---

## 10. 新发现问题

### P0/P1

- **P1**：Agent 权限配置尚未在 WorkerRuntime 强制执行；当前不能宣称权限已形成运行时安全边界。

### P2/P3

- 人工协作模式的逐任务计划编辑/Agent 指定 UI 未完成；
- 预算参数编辑未开放；
- 自动更新安装未实现；
- 随系统启动仅持久化配置；
- Provider 连接测试是配置/脚本化检查，不是真实付费 API 连通性测试（按任务禁止真实调用）。

---

## 11. 未完成事项

- 不启动 UI-06；
- 未调用真实 DeepSeek/OpenAI/Qwen/Codex；
- 未修改 65/70/75 阈值、预算安全政策、Fallback、ReviewGate；
- 未实现真正的 Electron 自动更新安装、运行时 Agent 权限强制、完整人工任务计划编辑。

---

## 12. 最终验收结论

```text
UI-05 = PARTIAL
```

已完成并真实可用的部分：

- Provider/Model 配置、DPAPI Key 安全存储与脱敏；
- Agent 动态注册、测试、启用/停用、自动选择；
- 自动/人工模式持久化与人工首选 Agent 调度；
- 预算/上下文读取；
- 软件设置持久化；
- 8 步新手引导、Scripted 演示、退出恢复；
- Electron 深浅色、三尺寸、重启持久化；
- 全量测试 252/252。

未通过 DONE 标准的部分：

- 权限运行时强制执行（P1）；
- 完整人工协作计划编辑与逐任务 Agent 指定；
- 预算编辑、自动更新安装、系统启动项接入。

因此不能宣布 UI-05 DONE，也不能进入 UI-06。
