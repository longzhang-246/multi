# Multi-AI Dev Console

Windows 多 Agent 自动开发控制台：任务拆分、依赖调度、Git worktree 隔离、真实测试验收、进程树监管、可视化独立终端。

## 当前能力

- 两个 scripted Agent 真实并行执行（不是串行假并发）
- 每任务独立 Git worktree / 分支
- Agent 只允许写任务声明的文件
- 控制平面独立执行 `node --test`，按真实退出码验收
- 失败 → Retrying → 修复重试 → 上限 Failed
- JSON 原子持久化 + JSONL 事件
- Dashboard 展示任务 / Agent / 测试 / 事件 / 审批
- Electron 桌面壳
- 每 Agent 独立 ConPTY 终端；xterm.js ANSI/颜色/滚动/resize
- 关闭窗口只 detach；重新打开恢复历史
- 独立 Supervisor 后台进程；关闭/强杀 Electron 后 Agent 继续运行，重新打开可 attach
- Windows Job Object 监管进程树；父进程异常退出自动清理后代
- 心跳看门狗、启动恢复、API 预算硬限制、危险操作审批
- 终端命令策略：固定 cwd、禁止 cd/绝对路径/重定向/危险命令

## 不能做

- 当前不能完成真实 AI 开发任务：Codex 额度耗尽，DeepSeek 无 API Key；`scripted` 不是模型调用。
- 还是固定 Demo Planner，不是任意需求自动拆分。
- 未接入 SQLite；当前 JSON Store。
- 未实现 OS 级文件系统沙箱；ConPTY 命令策略不能替代低权限账户/AppContainer/VM。
- C2（共享桌面键鼠）与 C3（隔离桌面）未开发。
- 未完成安装包签名。

## 快速开始

```powershell
npm install
npm run build
npm run doctor
npm run demo
npm run serve         # http://127.0.0.1:7791
npm run desktop       # Electron 控制台
npm run visual:test   # 两 Agent 独立 ConPTY + detach/attach + ANSI
npm run dashboard:test # Dashboard 终端按钮真实 E2E
npm run restart:test  # 关闭/强杀 Electron 后 Supervisor/PTY 存活 + 重新 attach
npm run autonomous:demo # Autonomous 编排框架：并行开发→Review→Fixer→集成（scripted，realAi=false）
npm run deepseek:preflight # 最小真实 DeepSeek 请求（需要用户环境变量，不输出 Key）
npm test              # 84 项
```

npm 镜像（本机实测 registry.npmjs.org 不通）：

```powershell
npm install --registry=https://registry.npmmirror.com
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
```

## 目录

```text
src/core/            状态机、Store、调度、工作区、测试、恢复、Provider、视觉会话、Supervisor
src/cli.ts           doctor / demo / status / resume / serve
src/server.ts        本地 API + SSE
src/supervisor-main.ts  独立后台 Supervisor
dashboard/           控制台原生 HTML/CSS/JS
desktop/main.js      Electron 多窗口宿主
tools/JobKeeper.exe  Windows Job Object 监管器
config/budget.json   真实 API 预算硬限制
docs/                架构、审计、P2 状态与证据
tests/               node:test 单元/集成测试
```

## 证据

- `docs/evidence/unit-tests-p2v2.txt`：34/34
- `docs/evidence/visual-test-report.json`：13/13
- `docs/evidence/dashboard-test-report.json`：Dashboard 按钮 E2E
- `docs/evidence/restart-test-report.json`：跨 Electron 重启 12/12
- `docs/evidence/visual-beta.png`：ANSI 颜色 + 密码脱敏
- `docs/evidence/restart-attach.png`：重新打开后恢复真实历史

## 关键文档

- [P2-05 状态](docs/P2_V05_STATUS.md)
- [Supervisor Token / suspended ConPTY](docs/P2_SECURITY_AUTH.md)
- [文件系统隔离评估](docs/SECURITY_FS_ISOLATION.md)
- [Dynamic Planner / Context / Review Gate](docs/P2_PLANNER_CONTEXT.md)
- [Autonomous Orchestrator](docs/AUTONOMOUS_ORCHESTRATOR.md)
- [后台 Run / 预算 / 流式上下文](docs/P2_10_11_12_STATUS.md)
- [真实 AI 验收前置条件](docs/REAL_AI_ACCEPTANCE.md)
- [安全恢复流程](docs/P2_RECOVERY.md)
- [Token URL / SSE 扫描证据](docs/evidence/security-token-url-scan.txt)
- [P3-00 基线审计](docs/P3_00_AUDIT.md)
- [P2-13 真实 DeepSeek 闭环](docs/P2_13_REAL_DEEPSEEK_ACCEPTANCE.md)
- [P3-01 GPT Supervisor](docs/P3_01_GPT_SUPERVISOR.md)
- [P3-02 执行模型调度](docs/P3_02_EXECUTION_ROUTER.md)
- [P3-03 三 AI Dashboard](docs/P3_03_DASHBOARD.md)
- [P3-04 安全与预算](docs/P3_04_SECURITY_BUDGET.md)
- [P3-05 三 AI 平等协作与智能调度](docs/P3_05_STATUS.md)
- [P3-05-00 审计](docs/P3_05_00_AUDIT.md)
- [P3-05-05 自动故障接管](docs/P3_05_05_TAKEOVER.md)
- [P3-05-08 结构化 Reviewer](docs/P3_05_08_STRUCTURED_REVIEW.md)
- [P3-05-09 Dashboard 交接时间线](docs/P3_05_09_DASHBOARD.md)
- [P3-06-00 Qwen 审计](docs/P3_06_00_AUDIT.md)
- [P3-06-01 Qwen 真实预检](docs/P3_06_01_QWEN_PREFLIGHT.md)
- [P3-06-02 Qwen Commander 状态](docs/P3_06_02_QWEN_COMMANDER.md)
- [P3-06-R1~R4 整改报告](docs/P3_06_R1_R4_REPORT.md)
- [P3-07 双模型协作第一阶段](docs/P3_07_STATUS.md)
- [P3-07-00 审计](docs/P3_07_00_AUDIT.md)
- [P3-07-01 双模型并行](docs/P3_07_01_DUAL_MODEL.md)
- [P3-07-02 交叉审查](docs/P3_07_02_CROSS_REVIEW.md)
- [P3-07-03 Dashboard](docs/P3_07_03_DASHBOARD.md)
- [P3-07-04 Codex 准备](docs/P3_07_04_CODEX_READINESS.md)
- [P3-08 稳定性与自动化增强](docs/P3_08_STATUS.md)
- [P3-08-00 审计](docs/P3_08_00_AUDIT.md)
- [P3-08-01 RunQueue](docs/P3_08_01_RUN_QUEUE.md)
- [P3-08-02 Agent 健康](docs/P3_08_02_AGENT_HEALTH.md)
- [P3-08-03 双向接管](docs/P3_08_03_TAKEOVER.md)
- [P3-08-06 预算](docs/P3_08_06_BUDGET.md)
- [P3-08-07 Dashboard](docs/P3_08_07_DASHBOARD.md)
- [P3-08-08 安全边界](docs/P3_08_08_SECURITY.md)
- [P3-08-09 验收](docs/P3_08_09_ACCEPTANCE.md)
- [P3-09 生产级稳定性](docs/P3_09_FINAL_REPORT.md)
- [P3-09 验收矩阵](docs/P3_09_ACCEPTANCE_MATRIX.md)
- [P3-09-00 审计](docs/P3_09_00_AUDIT.md)
- [P3-09-01 Suspended Launcher](docs/P3_09_01_SAFE_LAUNCH.md)
- [P3-09-02 进程健康](docs/P3_09_02_PROCESS_HEALTH.md)
- [P3-09-03 恢复](docs/P3_09_03_RECOVERY.md)
- [P3-09-04 预算暂停](docs/P3_09_04_BUDGET_PAUSE.md)
- [P3-09-05 Final Reviewer](docs/P3_09_05_FINAL_REVIEWER.md)
- [P3-09-06 Soak 状态](docs/P3_09_06_SOAK.md)
- [P3-10 真实运行可靠性验收](docs/P3_10_FINAL_REPORT.md)
- [P3-10 验收矩阵](docs/P3_10_ACCEPTANCE_MATRIX.md)
- [P3-10-00 审计](docs/P3_10_00_AUDIT.md)
- [P3-10-02 进程故障](docs/P3_10_02_PROCESS_FAULTS.md)
- [P3-10-03 Supervisor 恢复](docs/P3_10_03_SUPERVISOR_RECOVERY.md)
- [P3-10-04 预算暂停](docs/P3_10_04_BUDGET_PAUSE.md)
- [P3-10-05 安全审计](docs/P3_10_05_SECURITY.md)
- [P3-10-06 Soak](docs/P3_10_06_SOAK.md)
- [P3-11 Worker 独立进程审计](docs/P3_11_00_AUDIT.md)
- [P3-11 实施计划](docs/P3_11_IMPLEMENTATION_PLAN.md)
- [P3-11-01 WorkerHost PoC](docs/P3_11_01_WORKER_HOST_POC.md)
- [P3-11-02 TaskExecutor 提取](docs/P3_11_02_TASK_EXECUTOR.md)
- [P2-V02 状态](docs/P2_V02_STATUS.md)
- [P2-V01 状态](docs/P2_V01_STATUS.md)
- [C 模式架构](docs/C_MODE_ARCHITECTURE.md)
- [Phase 2 计划](docs/PHASE2_PLAN.md)

## Codex / DeepSeek

```powershell
node dist/src/cli.js demo --provider codex
$env:DEEPSEEK_API_KEY = "sk-..."
```
- [P3-11 GPT API 配置](docs/P3_11_GPT_API_CONFIG.md)
- [P3-12 GPT 接入](docs/P3_12_GPT_INTEGRATION.md)
- [P3-11-02-R3 追踪报告](docs/P3_11_02_R3_TRACE_REPORT.md)
- [P3-12-08 GPT E2E](docs/P3_12_08_GPT_E2E.md)
- [P3-12-09 三模型交叉审查](docs/P3_12_09_CROSS_REVIEW.md)
- [P3-13 GPT Reviewer 稳定性](docs/P3_13_GPT_REVIEWER_FIX.md)
- [P3-13-R1 GPT Fixer 根因修复](docs/P3_13_R1_GPT_FIXER.md)
- [P3-13-R2 GPT Fixer 负例](docs/P3_13_R2_GPT_FIXER_NEGATIVE.md)
- [P3-13-R3 最终审查调度](docs/P3_13_R3_FINAL_AUDIT.md)
- [P3-14 架构审计](docs/P3_14_ARCHITECTURE_AUDIT.md)
- [P3-14 实施计划](docs/P3_14_IMPLEMENTATION_PLAN.md)
- [P3-14 验收矩阵](docs/P3_14_ACCEPTANCE_MATRIX.md)
- [P3-14-01 三模型真实并行](docs/P3_14_01_THREE_MODEL_PARALLEL.md)
- [P3-14-02 三模型交叉审查](docs/P3_14_02_CROSS_REVIEW.md)
- [P3-14-02-R1 安全审查整改](docs/P3_14_02_R1_FINAL_REPORT.md)
- [P3-14-02-R2 Timeout 验收](docs/P3_14_02_R2_TIMEOUT_TEST.md)
- [P3-14-02-R2 冲突验收](docs/P3_14_02_R2_DISAGREEMENT_TEST.md)
- [P3-14-02-R2 最终报告](docs/P3_14_02_R2_FINAL_REPORT.md)
- [P3-14-02-R3 Consensus 生产接入](docs/P3_14_02_R3_FINAL_REPORT.md)
- [P3-14-02-R4 独立集成](docs/P3_14_02_R4_PARALLEL_INTEGRATION.md)
- [P3-14-02-R4 Codex 状态](docs/P3_14_02_R4_CODEX_STATUS.md)
- [P3-14-02-R4 最终报告](docs/P3_14_02_R4_FINAL_REPORT.md)
- [P3-14-03 六向接管](docs/P3_14_03_FINAL_REPORT.md)
- [P3-14-03-R1 NUL 整改](docs/P3_14_03_R1_FINAL_REPORT.md)
- [P3-14-03-R2 NUL 根因修复](docs/P3_14_03_R2_FINAL_REPORT.md)
- [P3-14-03-R3 异常矩阵](docs/P3_14_03_R3_FINAL_REPORT.md)
- [P3-14-04 Worker 进程审计](docs/P3_14_04_FINAL_REPORT.md)
- [P3-14-04-A Provider Worker](docs/P3_14_04_A_FINAL_REPORT.md)
- [P3-14-04-A-R1 TaskExecutor Worker](docs/P3_14_04_A_R1_FINAL_REPORT.md)
- [P3-14-04-A-R2 Worker 主链路](docs/P3_14_04_A_R2_FINAL_REPORT.md)
- [P3-14-04-B TaskExecutor Worker](docs/P3_14_04_B_FINAL_REPORT.md)
- [P3-14-04-C-R2 IPC 架构设计](docs/IPC_ARCHITECTURE_DECISION.md)
