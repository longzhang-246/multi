# 第二阶段实施计划（P2）

> 基线：`AUDIT_PHASE2.md`，Git `b78dc8a`
> 原则：保留现有调度/隔离/测试能力；不把 Scripted 当 AI；每模块先测试再提交。
> **本轮只审计，本文件是开发计划，不代表已实现。**

## 1. 目标与边界

### 目标

把现有“单机调度原型”升级为：

- 一个目标输入 → Dynamic Planner 拆任务图
- 多个真实 AI（DeepSeek/Codex）在独立 worktree 并行开发
- Developer → Tester → Reviewer → Fixer → Integrator 闭环
- 真实测试通过才合并
- 额度/Key/崩溃/上下文超限时可阻塞、恢复或续接
- Dashboard 显示真实 AI、模型、上下文、费用、审批与操作

### 边界

- 不修改其他项目；
- 不使用生产数据库/账号；
- 不在无 Key/无额度时伪造 AI 结果；
- 不一次性重写全部模块，按 P2-01 → P2-10 推进。

## 2. 目标架构增量

```
┌──────────────────────────────────────────────────────────────┐
│ Dashboard                                                    │
│ AI/模型 · 任务 · 日志 · 文件 · 测试 · 费用 · 上下文 · 操作      │
└──────────────────────────┬───────────────────────────────────┘
                           │ API/SSE
┌──────────────────────────▼───────────────────────────────────┐
│ Control Plane                                                │
│  Goal API → Planner → TaskGraph Validator → Scheduler        │
│      │          │              │                             │
│      │          │         Review/Fix Loop                    │
│      │          │              │                             │
│      │     Context Manager     │                             │
│      │     Budget/Approval     │                             │
│      └──────────┬──────────────┘                             │
│                 ▼                                             │
│   Agent Runtime (Developer/Reviewer/Tester/Fixer/Integrator)  │
│                 │                                             │
│   Workspace (worktree) + Process Supervisor (Job Object)      │
│                 │                                             │
│   Provider v2 (DeepSeek streaming/tools, Codex, extension)    │
└──────────────────────────────────────────────────────────────┘
```

### 2.1 新增核心服务

| 服务 | 职责 | 关键接口 |
| --- | --- | --- |
| `PlannerService` | 需求→任务图 | `plan(goal, repoSnapshot): TaskGraph` |
| `TaskGraphValidator` | 依赖/环/文件声明/验收校验 | `validate(graph)` |
| `ReviewService` | 独立审查任务 diff/测试 | `review(task, workspace): ReviewResult` |
| `FixService` | 根据 Review/Test 失败创建修复任务 | `createFixTask(...)` |
| `ContextManager` | token 估算、预警、checkpoint、handoff | `shouldHandoff()`, `buildHandoff()` |
| `BudgetGuard` | 调用前预算/额度检查 | `preflight(provider, task)` |
| `ApprovalService` | 高风险操作审批 | `request()`, `approve()`, `deny()` |
| `ProcessSupervisor` | Job Object/进程树/超时/孤儿清理 | `spawnInJob()`, `killJob()` |
| `Integrator` | 仅合并通过 Review+Test 的分支 | `integrate(project, tasks)` |

### 2.2 Provider v2

统一能力声明：

```ts
interface ProviderCapabilities {
  streaming: boolean;
  nativeTools: boolean;
  structuredOutput: boolean;
  resumableSession: boolean;
  maxContextTokens?: number;
  supportsVision?: boolean;
}
```

统一事件：

```
provider.started
provider.delta        // 流式文本
provider.tool_call    // 工具调用请求（若 Provider 支持）
provider.tool_result
provider.usage
provider.completed
provider.failed
provider.blocked      // quota/auth
```

DeepSeek v2：

- `stream: true` SSE 解析；
- tool calling（`tools`/`tool_choice`）或严格的工具协议；
- 工具执行由控制平面完成，模型不能直接获得 shell；
- 429/5xx 退避，401/402 不重试；
- token 统计与预算预检。

Codex v2：

- 保持 `codex exec --json`，增加 `--output-schema`（如可用）或本地 JSON 校验；
- 解析工具/文件事件；
- 额度/登录错误分类；
- 记录 session/usage（若 CLI 提供）；
- 失败不影响其他 Provider 的任务。

## 3. 数据模型增量

在现有 JSON/SQLite 设计上增加：

- `Tasks.parent_task_id`：续接/修复任务关联
- `Tasks.kind`：develop/review/fix/test/integrate
- `Runs.last_token_estimate`、`context_window`、`context_used_pct`
- `ReviewResults`：reviewer、findings、severity、passed
- `FileChanges`：task/run、path、before_hash、after_hash、diff_path
- `ProviderCalls`：request/response 摘要、token、cost、status
- `Approvals.payload`：命令/路径/风险/审批人
- `Handoffs`：from_task、to_task、summary、files、tests、next_steps

SQLite 迁移可作为 P2-02，或先保持 JSON Store 并在 P2-06 迁移；接口不变。

## 4. 任务清单与依赖

| ID | 任务 | 依赖 | 验收 |
| --- | --- | --- | --- |
| P2-01 | 基线冻结：新增 audit 文档、保留现有测试 | 无 | 22/22 仍通过 |
| P2-02 | Provider v2 接口、流式事件、能力声明 | P2-01 | 单测：事件顺序/错误分类 |
| P2-03 | DeepSeek 流式 + tool calling + 预算预检 | P2-02 | 有 Key 时真实代码任务 A；无 Key 不请求 |
| P2-04 | Codex 适配增强：schema/日志/额度隔离 | P2-02 | 额度恢复后真实任务 B；额度时 Blocked 不重试 |
| P2-05 | Process Supervisor：Job Object + 心跳看门狗 + 孤儿清理 | P2-01 | 杀进程树/断电恢复测试 |
| P2-06 | Dynamic Planner：repo scan + TaskGraph + schema 校验 | P2-02 | 目标→任务图单测；拒绝环/冲突/空验收 |
| P2-07 | 角色闭环：Developer/Reviewer/Tester/Fixer/Integrator | P2-06 | 审查退回修复；测试失败不合并 |
| P2-08 | Context Manager + 结构化 Handoff + 续接任务 | P2-02/06 | 模拟 80% 阈值，生成 handoff，不重复已完成 |
| P2-09 | Dashboard v2：模型/上下文/费用/暂停/审批/文件 | P2-03/05/07/08 | 真实状态 API；无假进度 |
| P2-10 | 第二阶段验收 A–J | 全部 | 真实日志/退出码/Git 证据 |

### 4.1 推荐执行顺序

```
P2-01 基线
  → P2-02 Provider v2
      → P2-03 DeepSeek（需 Key）
      → P2-04 Codex（等额度）
  → P2-05 进程/预算/审批基础设施
  → P2-06 Planner
      → P2-07 Review/Fix 闭环
      → P2-08 上下文续接
          → P2-09 Dashboard v2
              → P2-10 验收
```

P2-03 与 P2-04 可以并行；P2-05/P2-06 可以并行；P2-07 依赖两者。

## 5. 每阶段验收门槛

### P2-02 Provider v2

- 事件顺序测试：started → delta(s) → usage → completed；
- 错误分类：401/402/429/timeout/network；
- 无 Key 不启动请求；
- 任务心跳/取消不泄漏。

### P2-03 DeepSeek

- 真实 Key 下独立完成一个小任务（创建文件 + 测试通过）；
- 流式 token 在 Dashboard 可见；
- 工具调用只允许 claimed 文件；
- 预算超额 Blocked，不重试；
- 失败不产生 Completed。

### P2-04 Codex

- 额度恢复后独立完成一个任务；
- 额度不足时 Blocked，attempts 不增加；
- 不影响同项目其他 Provider 的任务。

### P2-05 安全

- Windows Job Object 能限制/杀死所有子进程；
- 应用崩溃后重启：无孤儿 Codex/Node 进程；
- 心跳超时触发取消；
- 路径越界/危险命令/未声明文件被拒绝；
- 审批记录可追溯。

### P2-06 Planner

- 输入目标生成合法 TaskGraph；
- 环检测、依赖缺失、文件冲突拒绝；
- 每个任务有验收命令/预期文件；
- 任务 key + inputHash 去重；
- 不能生成“无法验证”的任务。

### P2-07 Review/Fix

- Developer 完成 → Reviewer 审查；
- Reviewer 发现错误 → FixTask → 修复 → 重跑测试；
- 最大修复轮次后 Failed；
- 测试失败/审查失败都不得合并；
- 合并失败有原因。

### P2-08 上下文

- token 估算达到 80% 触发 handoff；
- 生成结构化摘要（已完成/文件/测试/未完成/下一步）；
- 新任务注入摘要，不复制全量历史；
- 旧任务与新任务有 `parent_task_id`；
- 恢复后不重复已完成步骤。

### P2-09 Dashboard

- 显示 AI 名称/模型/当前任务/状态；
- 显示上下文百分比、API 调用/费用；
- 显示当前修改文件、测试结果、耗时；
- 暂停/恢复/取消/审批可用且真实调用后端；
- 不伪造进度。

## 6. 验收标准 A–J 对应测试设计

| ID | 设计 |
| --- | --- |
| A | DeepSeek 独立创建 `greet.js` 并通过测试；保存 API 事件/exitCode/git diff |
| B | Codex 独立创建 `sum.js` 并通过测试；保存 JSONL/exitCode/git diff |
| C | DeepSeek + Codex 同时执行两个不同文件任务，时间重叠 > 0 |
| D | Developer 完成 → Reviewer 产出 findings（即使通过也要有独立 review 记录） |
| E | 人为注入错误 → Reviewer/Fixer 修复 → 复测通过 |
| F | 故意让测试失败，任务必须 Failed/Retrying，不能 Completed |
| G | 未通过 Review/Test 的分支不得 merge；集成前再次全量测试 |
| H | 强杀 Agent 进程 → 恢复任务、清理孤儿、日志可追溯 |
| I | 模拟 token 80% → 生成 handoff/续接任务，旧任务不重复 |
| J | 模拟 402/额度 → Blocked，attempts 不增加，不自动重试 |

## 7. 风险与前置条件

| 前置条件 | 当前 | 影响 |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | 未配置 | A、C、部分 D/E 无法真实跑 |
| Codex 额度 | 2026-11-22 18:09 后恢复 | B、C 无法真实跑 |
| Docker/Job Object | Docker 停止；Job Object 未实现 | 安全验收 H/隔离不完整 |
| 现有 JSON Store | 可用 | SQLite 迁移未做，数据量大时需升级 |
| Dashboard | 基础版 | P2-09 前无法看到上下文/费用/审批 |

**禁止：** 在无 Key/额度时把 `scripted` 结果写成 A/B/C 通过。

## 8. Git 提交策略

每完成一个 P2 任务：

1. 新增/修改代码；
2. 跑对应单测 + 回归；
3. `git commit` 提交点（消息含任务 ID）；
4. 更新 `PROJECT_STATUS`；
5. 报告实际测试、未解决项、下一任务。

## 9. 本轮结论

- 现有工程可继续演进，不需要推倒；
- 第一阶段的核心调度/隔离/测试是真实现，但真实 AI 与动态规划/审查/续接尚未完成；
- 第二阶段先解决 Provider 与 Planner，再补 Review/Fix、上下文、安全和 Dashboard。

**本轮只完成审计与计划，没有修改核心代码。**

## 10. C 模式并行工作流（P2-V）

新增产品要求：后台多 Agent + 独立可视化操作窗口。完整架构见 [`C_MODE_ARCHITECTURE.md`](./C_MODE_ARCHITECTURE.md)。

### 10.1 三种能力

- **C0 后台代码执行**：默认；worktree + 文件/命令/测试；不依赖鼠标；当前已实现。
- **C1 终端可视化**：每 Agent 独立 ConPTY 窗口；关闭窗口不终止任务；可并行；P2-V02 实现。
- **C2 共享桌面 GUI**：真实键鼠操作；全局 InputBroker 单租约；其他窗口只读；P2-V03 实现。
- **C3 隔离桌面 GUI**：RDS/AVD/Hyper-V 每会话独立输入；真正并行；P2-V05 研究/可选。

### 10.2 任务与依赖

| ID | 任务 | 依赖 | 验收 |
| --- | --- | --- | --- |
| P2-V00 | C 模式架构与接口评审 | 无 | 本文档 + 接口 |
| P2-V01 | `VisualSessionManager`/`InputBroker`/窗口管理骨架 | P2-V00 | 单测：租约互斥、detach 不杀任务 |
| P2-V02 | ConPTY 终端 + Electron 多窗口 + 观察 | P2-V01、P2-05 | 两 Agent 独立终端；关窗后任务继续 |
| P2-V03 | Shared Desktop 抓屏/输入/人工接管 | P2-V02、P2-05 | 单输入租约；接管暂停 Agent |
| P2-V04 | 操作日志 + Dashboard 可视化会话 | P2-V03 | 鼠标/键盘/终端/文件日志可追溯 |
| P2-V05 | 隔离会话后端可行性（RDS/Hyper-V） | P2-V03 | 单 VM 真并行验证或明确不可用 |

**实施状态（2026-11-21）：**

- P2-V00：✅ 已完成（`docs/P2_V00_INTERFACE_REVIEW.md`）。
- P2-V01：✅ 已完成（SessionManager/InputBroker/WindowManager + 单测）。
- P2-V02：✅ 已完成（xterm.js、ANSI、resize、历史、跨 Electron 重启、Dashboard E2E）。
- P2-V03/V05：未开始（C2/C3）。
- P2-V04：部分（可视化窗口 + ActionLog + 审批面板已完成；C2 鼠标/键盘/文件日志待补）。
- P2-02 未修改；P2-05 本轮已实现（Job Object、看门狗、孤儿清理、预算、审批）。

### 10.3 排期约束

- P2-02/P2-05 不因 C 模式改接口；
- P2-V00/V01 可先行，不依赖 Provider；
- P2-V02/V03 复用 P2-05 的 Job Object；
- P2-V05 不是 Windows 11 客户端默认可用的能力，必须先验证基础设施；
- 禁止用多个假鼠标指针冒充 C3。

### 10.4 验收

- V-01 关闭观察窗口不终止后台任务；
- V-02 两个 Agent 独立终端/PTY；
- V-03 同一时刻只有一个输入租约；
- V-04 人工接管先暂停 Agent；
- V-05 操作日志链式可追溯；
- V-06 C3 未具备时明确 Blocked，不伪造。
