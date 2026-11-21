# Multi-AI Dev Console

一个面向 Windows 的多 Agent 自动开发控制台：任务拆分、依赖调度、Git worktree 隔离、真实测试验收、检查点恢复和可视化控制台。

> 当前版本 **0.1.0（第一阶段）**：架构与核心调度原型已完成；真实 DeepSeek/Codex 调用受外部额度/Key 阻塞，详见 `docs/PROJECT_STATUS.md`。

## 现在能做什么

- 生成两任务开发计划（当前为固定 Demo Planner）
- 为每个任务创建独立 Git worktree / 分支
- 两个 Agent 真实并行执行（不是串行伪并发）
- Agent 只允许写任务声明的文件
- 控制平面独立执行 `node --test`，用真实退出码验收
- 测试失败 → Retrying → 修复重试 → 上限后 Failed
- 任务状态机 + JSON 原子持久化 + JSONL 事件日志
- 合并两个 Agent 分支，运行集成回归
- Dashboard 展示真实任务/Agent/测试/事件
- Electron 桌面壳
- 启动恢复：Running → Ready，Run 标记 crashed
- Provider 适配器：Codex CLI、DeepSeek API、Scripted

## 不能做什么（必须知道）

- **当前不能完成真实 AI 开发任务**：
  - Codex CLI 已登录，但额度耗尽（2026-11-22 18:09 后恢复）
  - DeepSeek 没有 API Key
  - 因此本轮的“两个 Agent 并行”使用 `scripted` Provider：真实写文件、真实测试，但**不是模型调用**
- 仍是固定 Demo Planner，不是任意需求自动拆解
- 未接入 SQLite（设计已完成，原型使用 JSON Store）
- 未实现 OS 级沙箱；只在受控 fixture 上运行测试
- 未实现完整审批 UI、Docker 隔离、安装包签名

## 快速开始

```powershell
npm install
npm run build
npm run doctor
npm run demo          # 两个 scripted Agent 并行 + 真实测试 + 集成回归
npm run serve         # http://127.0.0.1:7791
npm run desktop       # Electron 控制台
npm run visual:test   # 两个独立 ConPTY 窗口 + detach/attach 验收
npm test              # 27 项测试
```

如果 `registry.npmjs.org` 不通（本机实测），改用镜像：

```powershell
npm install --registry=https://registry.npmmirror.com
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
```

运行测试：

```powershell
npm test
```

## 目录

```
src/core/            状态机、Store、调度器、工作区、测试、恢复、Provider
src/cli.ts           doctor / demo / status / resume / serve
src/server.ts        本地 API + SSE
dashboard/           控制台前端（原生 HTML/CSS/JS）
desktop/main.js      Electron 桌面壳
docs/                架构、Agent、调度、Provider、数据库、安全、恢复、验收
runs/                每次 Demo 的证据包（gitignored）
data/                state.json + events.jsonl（gitignored）
workspaces/          Git worktree（gitignored）
tests/               node:test 单元测试
```

## 证据

最近一次成功运行的证据：

- `runs/demo_20261121010733_1d288d/summary.json`
- `runs/demo_20261121010733_1d288d/integration-artifacts/`
- `logs/demo_20261121010733_1d288d.log`
- `docs/evidence/scripted-demo-summary.json`
- `docs/evidence/unit-tests.txt`

关键事实：

- 两个任务时间区间重叠 **1602ms**
- 两个验收测试 `exitCode=0`
- 集成全量回归 `exitCode=0`
- Provider 明确标注 `scripted`，Dashboard 显示“非 AI”

## Codex / DeepSeek

```powershell
# Codex：当前会因额度被 Blocked，不会无限重试
node dist/src/cli.js demo --provider codex

# DeepSeek：必须先设置 Key
$env:DEEPSEEK_API_KEY = "sk-..."
node dist/src/cli.js demo --provider deepseek
```

## 架构自检

见 `docs/PROJECT_STATUS.md` 第 6 节，逐项回答并行、真实编辑、冲突保护、恢复、无限循环、付费误调用、破坏其他项目、Windows 独立运行、扩展模型、真实日志十项检查。

## 第二阶段审计

第二阶段开始前先做了只读审计，未改核心代码：

- `docs/AUDIT_PHASE2.md`：8 项能力审计、A–J 验收状态、风险清单
- `docs/PHASE2_PLAN.md`：P2-01 至 P2-10 任务、依赖、验收门槛
- `docs/C_MODE_ARCHITECTURE.md`：C 模式（后台 + 独立可视化窗口）与输入租约设计

## 安全边界

- 每个任务独立 worktree，禁止两个 Agent 直接共享工作区
- 文件写入必须命中 `fileClaims`
- 命令执行白名单 + 无 shell + 超时 + 进程树杀灭
- 危险命令/未声明文件会 Blocked 并创建 Approval 记录
- 不复制 Codex 凭据、不记录 API Key
- 本项目不会修改其他项目；所有 Demo 在 `runs/` 下的 fixture 中进行
