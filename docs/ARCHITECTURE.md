# Multi-AI Dev Console — 系统架构

> 版本：0.1.0（V1 第一阶段）
> 状态：架构设计已完成；核心调度原型正在实现。
> 原则：**任何“完成”都必须有真实的文件差异 + 测试退出码 + 日志证据。模型自述不算验收。**

## 1. 目标与非目标

### 目标

Multi-AI Dev Console 是一套 Windows 桌面端的多 Agent 自动开发控制台，能够：

1. 接收一个开发目标，拆分为有依赖关系的任务图；
2. 把任务分配给不同 Agent，在**独立 Git worktree** 中并行执行；
3. 调用 Codex / DeepSeek 等模型执行真实代码修改；
4. 在 Agent 返回后，由控制平面执行真实构建/测试，收集证据；
5. 测试失败时生成修复任务并重新验证，带重试上限；
6. 进程崩溃、断电、Agent 卡死后，从检查点恢复；
7. 危险操作进入人工审批队列；
8. Dashboard 展示真实任务状态、日志、测试结果和阻塞原因。

### 非目标（V1）

- 不承诺“无人值守完成任意大型项目”；
- 不让模型直接写生产数据库或发布生产环境；
- 不在没有 API 凭据的情况下伪造真实 AI 调用；
- 不把 scripted/mock Agent 当作真实模型能力展示；
- 不做云端多租户。

## 2. 总体分层

```
┌──────────────────────────────────────────────────────────────────┐
│ Electron Desktop Shell (Windows)                                 │
│  - BrowserWindow / native window                                 │
│  - 启动本地 Control Plane，加载 Dashboard                         │
└───────────────────────────────┬──────────────────────────────────┘
                                │ HTTP + SSE (127.0.0.1 only)
┌───────────────────────────────▼──────────────────────────────────┐
│ Control Plane (Node.js, single writer)                           │
│  ┌──────────────┐  ┌──────────────┐  ┌─────────────────────────┐ │
│  │ Orchestrator │→ │  Scheduler   │→ │   Agent Runtime         │ │
│  │ 规划/依赖/验收│  │ 并发/重试/暂停│  │ 上下文/超时/日志/取消   │ │
│  └──────────────┘  └──────────────┘  └───────────┬─────────────┘ │
│         │                  │                      │               │
│  ┌──────▼──────┐    ┌──────▼──────┐     ┌─────────▼────────────┐ │
│  │ State Store │    │ Workspace   │     │ Provider Adapters    │ │
│  │ JSON/SQLite │    │ Git worktree│     │ Codex / DeepSeek /   │ │
│  │ Event Log   │    │ File claims │     │ Scripted             │ │
│  └─────────────┘    └─────────────┘     └─────────┬────────────┘ │
│                                                    │              │
│  ┌──────────────┐  ┌──────────────┐     ┌─────────▼────────────┐ │
│  │ Test Runner  │  │ Recovery     │     │ Tool Execution       │ │
│  │ 真实测试证据  │  │ 检查点/交接  │     │ 文件/命令/权限边界   │ │
│  └──────────────┘  └──────────────┘     └──────────────────────┘ │
└──────────────────────────────────────────────────────────────────┘
```

### 2.1 Control Plane

单 Node 进程，负责所有状态写入（single writer），避免桌面端与后台同时写数据库。Electron 只做窗口壳，不直接持有业务状态。

### 2.2 Orchestrator

- 理解目标；
- 生成任务图（JSON，带 `dependsOn`、`fileClaims`、`acceptance`）；
- 分配 Agent/Provider；
- 根据真实测试结果决定 Review/Completed/Retrying；
- 汇总最终交付。

V1 的规划器分为：

| Planner | 状态 | 说明 |
| --- | --- | --- |
| `StaticPlanner` | 已实现（原型） | 固定两任务夹具，用于验证调度/工作区/测试链路 |
| `CodexPlanner` | 已设计，未实测 | 通过 Codex CLI 生成严格 JSON 计划；当前额度耗尽 |
| `DeepSeekPlanner` | 已设计，未实测 | 需要 API Key |

### 2.3 Scheduler

负责任务状态机、依赖图、并发上限、文件声明冲突、超时、重试、暂停/恢复。详见 `SCHEDULER_DESIGN.md`。

### 2.4 Agent Runtime

每个 Agent 每次执行有一个独立 `Run`：

- 独立任务上下文；
- 独立 worktree；
- 独立日志文件；
- 独立 AbortController；
- 心跳与检查点；
- 真实测试结果。

禁止两个 Agent 直接在同一个工作区写文件。

### 2.5 Provider Adapter

统一 `Provider` 接口，屏蔽 Codex CLI 与 DeepSeek HTTP 的差异。适配器只负责“产生修改/返回结果”，不负责宣布任务完成。详见 `PROVIDER_DESIGN.md`。

### 2.6 Workspace Manager

- 每个任务一个 Git 分支 + worktree；
- 文件名声明（file claims）用于防止同一项目内并发修改同一文件；
- 完成后提交到任务分支；
- 集成阶段再合并到 integration 分支，重新跑测试。

### 2.7 Tool Execution

Agent 能使用的工具必须经过控制平面：

- `write_file`：路径必须在 worktree 内、必须已声明；
- `run_command`：命令白名单 + 超时 + 输出上限；
- `git_commit`：仅允许提交当前 worktree；
- 危险命令进入审批队列。

Codex CLI 自身会在 `workspace-write` 沙箱内执行工具；控制平面仍会在其后独立跑测试，不信任 Agent 的“测试通过”陈述。

### 2.8 Test Runner

真实执行验收命令（如 `node --test tests/greet.test.js`），保存：

- 命令、cwd、开始/结束时间、退出码；
- stdout/stderr 文件；
- 测试结果 JSON；
- git diff 摘要与 HEAD。

只有 `exitCode === 0` 且验收文件存在，才允许进入 Completed。

### 2.9 Recovery

启动时扫描 `Running` 任务和孤儿 `Run`：

- 心跳超时 → 取消进程树，任务回到 Ready；
- 已有 checkpoint → 携带交接摘要恢复；
- 已完成但未落库 → 仅补记录，不重复执行（幂等键）。

详见 `RECOVERY_DESIGN.md`。

### 2.10 Dashboard

本地 HTTP + SSE，展示：

- 项目/任务/Agent/Provider 真实状态；
- 每个 Run 的实时日志；
- 测试命令与退出码；
- 阻塞原因和审批请求。

不使用定时器伪造进度条。

## 3. 核心执行流程

```
用户目标
  → Planner 生成 Task Graph（JSON）
  → 校验 DAG / 文件声明 / 验收命令
  → 创建 Project + Workspaces（git worktree）
  → Scheduler 提升 Ready 任务
  → 并行启动 Agent Runtime（≤ concurrency）
      → 选择 Provider
      → 写入 Run / 心跳 / 日志
      → Agent 修改
      → 独立 Test Runner 验收
      → 失败：Retrying（带错误摘要）或 Failed
      → 通过：Review → Completed
  → 依赖满足后提升下游任务
  → Integrator 合并分支 + 全量测试
  → 输出证据包
```

## 4. 并行模型

真正的并行不是“同时发几个请求”这么简单，必须同时满足：

1. **工作区隔离**：每个任务独立 worktree；
2. **文件声明隔离**：重叠 `fileClaims` 的任务不并发；
3. **调度器并发**：多个 Run 同时处于 Running；
4. **事件分流**：日志/SSE 以 `runId + taskId` 关联，不能共用一个 current 指针；
5. **独立超时/取消**：一个 Agent 卡死不影响另一个；
6. **集成门禁**：并行结果合并后必须重新跑全量测试。

原型验收会记录两个任务的 `startedAt/endedAt`，证明时间区间真实重叠，而不是顺序执行。

## 5. 进程与故障边界

| 组件 | 进程 | 崩溃影响 | 恢复 |
| --- | --- | --- | --- |
| Electron Shell | 桌面进程 | 窗口消失，Control Plane 可能退出 | 重启后从 Store 恢复 |
| Control Plane | Node 子进程/主进程 | 所有调度停止 | checkpoint + 启动恢复 |
| Agent Provider | 子进程（Codex CLI）或 HTTP | 单任务失败 | 超时/重试/阻塞 |
| Test Runner | 子进程 | 单任务验收失败 | 记录并重试 |
| Git worktree | 磁盘 | 工作区损坏 | 标记 Blocked，人工处理 |

## 6. 技术栈与部署

- **运行时**：Node.js 20（与 Electron 33 匹配）；
- **桌面**：Electron 33；
- **核心**：TypeScript，编译到 CommonJS；
- **Dashboard**：原生 HTML/CSS/JS（V1 不引入前端框架，减少供应链与构建面）；
- **持久化**：V1 原型 JSON 原子写 + JSONL 事件日志；目标 SQLite（WAL），见 `DATABASE_DESIGN.md`；
- **Git**：系统 Git 2.56；
- **测试**：`node:test`。

### Windows 路径约束

- 安装/运行目录必须是 ASCII 路径；中文路径可能触发 Chromium/Electron 启动问题（本项目已实测）。
- 工作区根目录统一 `E:\codex\Multi-AI-Dev-Console\workspaces`；
- 所有路径写入前做 `path.resolve` + 前缀校验，禁止 `..`、符号链接逃逸。

## 7. 当前实现矩阵（架构评审用）

| 能力 | 设计 | 原型实现 | 说明 |
| --- | --- | --- | --- |
| 任务状态机 | ✅ | ✅ 已验证 | 22 项单测 |
| 依赖/并发调度 | ✅ | ✅ 已验证 | 1602ms 真实重叠 |
| Git worktree 隔离 | ✅ | ✅ 已验证 | 4 个 worktree |
| 文件冲突保护 | ✅ | ✅ 已验证 | file claims + 计划拒绝 |
| Codex 适配 | ✅ | 代码 + 离线/额度测试 | 额度阻塞，不能真实调用 |
| DeepSeek 适配 | ✅ | 代码 + 离线测试 | 无 Key，不能真实调用 |
| 真实测试验收 | ✅ | ✅ 已验证 | `node --test` exit 0 |
| 自动修复循环 | ✅ | ✅ 调度单测 | 真实 fixture 修复未验收 |
| 崩溃恢复 | ✅ | ✅ 单测 | 未做断电实测 |
| 审批 | ✅ | 部分 | 危险文件变更会建 Approval，无 UI |
| Dashboard | ✅ | ✅ 已验证 | Electron 截图 |
| 桌面壳 | ✅ | ✅ 已验证 | Electron 33 |

> 本表在 `PROJECT_STATUS.md` 中以实际运行结果为准，完成后更新为“已验证/阻塞”。

## 8. 关键不变量

1. 一个任务同一时刻最多一个活跃 Run；
2. 一个文件同一时刻最多被一个 Running 任务声明；
3. 没有测试证据，不得进入 Completed；
4. 达到重试上限后必须 Failed/Blocked，不能无限循环；
5. 所有付费调用前检查 Provider 可用性和预算；
6. 所有状态变更写事件日志；
7. Secrets 不进入状态库、日志、Git。

## 9. C 模式：后台 Agent + 独立可视化操作窗口

> 完整设计见 [`C_MODE_ARCHITECTURE.md`](./C_MODE_ARCHITECTURE.md)。本节只定义边界，避免把“窗口”误当成“独立桌面”。

C 模式把能力拆成三层，**不得混为一谈**：

| 层级 | 名称 | 是否真实 GUI | 输入 | 并行 |
| --- | --- | --- | --- | --- |
| C0 | 后台代码执行 | 否 | 无鼠标键盘 | ✅ |
| C1 | 终端可视化 | 否（ConPTY） | 终端键盘 | ✅ 独立 PTY |
| C2 | 共享桌面 GUI | 是 | 全局输入租约，单持有者 | ❌ GUI 串行 |
| C3 | 隔离会话 GUI | 是 | 每会话独立键鼠 | ✅ 需 RDS/VM |

硬约束（Windows 单交互会话）：

- 交互式窗口站 Winsta0 同一时刻只有一个 active desktop 接收输入；
- `CreateDesktop` 隐藏桌面不能同时接收物理输入，不能当作并行 GUI；
- `SendInput` 对非 active desktop 无效；
- Windows Sandbox 当前只支持一个实例；
- 因此 C2 只能“独立窗口 + 只读观察 + 单输入租约”；真正的并行 GUI 必须走 C3（RDS/AVD/Hyper-V 等）。

接口边界：

- `VisualSessionManager` 管理会话/窗口/状态；
- `InputBroker` 保证同一设备同时最多一个租约；
- 人工接管必须先暂停 Agent，再转移租约；
- 关闭观察窗口只 detach，不停止后台任务；
- 禁止伪造多个鼠标指针。

C 模式是独立工作流 P2-V，不改变 Provider v2 与 P2-05 的接口；实现排在 P2-05 之后，避免影响当前进度。
