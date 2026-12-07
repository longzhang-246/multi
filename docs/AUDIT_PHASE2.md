# 第二阶段审计报告 — 现有工程真实能力

> 审计时间：2026-11-21 09:13（Asia/Shanghai）
> 基线：`E:\codex\Multi-AI-Dev-Console`，Git `main` @ `b78dc8a`，工作区 clean
> 方法：阅读源码 + 执行现有测试/Demo + 检查真实日志/Worktree/进程/Provider 状态
> **本轮只审计，不改核心代码。**

## 0. 结论摘要

| 能力 | 状态 | 一句话 |
| --- | --- | --- |
| Codex Provider 真实命令调用 | 🟡 部分完成 | 真正调用了 `codex exec`，但额度耗尽，未成功产出代码 |
| DeepSeek API 请求/流式/工具调用 | 🟡 部分完成 | 有真实 HTTP 请求代码；**无流式、无 native tool calling**，且无 Key 未实测 |
| Agent 读取/修改/创建文件 | 🟢 已完成（受控） | 文件操作限制在 worktree + fileClaims；scripted 实测创建成功 |
| Git Worktree 任务隔离 | 🟢 已完成 | 实测 4 个 worktree：fixture、integration、2 个 Agent |
| 多 Agent 并行不同任务 | 🟢 调度层完成 | 实测两个任务重叠 1601ms；真实 AI 因额度未验证 |
| 测试结果决定任务完成 | 🟢 已完成 | 无 testResult 不得 Completed；真实 `node --test` 决定 |
| 异常退出恢复 | 🟡 部分完成 | 恢复函数与单测存在；未接入服务启动，无看门狗/孤儿进程清理 |
| 进程泄漏/文件冲突/无限重试 | 🟡 部分完成 | 无 Job Object；有超时杀树、fileClaims、maxAttempts、quota 不重试 |

**总判断：现有系统是一个可靠的单机调度/隔离原型，不是完整的第二阶段多 AI 平台。**
真实 AI 编程能力被 Codex 额度与 DeepSeek Key 阻塞；动态规划、Review/Fix 闭环、上下文续接、预算与 OS 级隔离尚未实现。

---

## 1. 代码与运行基线

### 1.1 当前运行证据

- `npm test`：**22 / 22 通过**，约 2.0 秒
- `node dist/src/cli.js demo`：
  - 两个任务 Completed
  - 时间重叠 **1601ms**
  - 启动差 214ms
  - 两个 `node --test` exitCode 0
  - 集成 `node --test` 2/2 PASS
- `git worktree list`：fixture + integration + 2 个 Agent 分支
- Codex：`codex-cli 0.166.0-alpha.6`，ChatGPT 已登录，额度耗尽
- DeepSeek：`DEEPSEEK_API_KEY` 不存在；无 Key 不请求
- Docker：CLI 存在，守护进程未启动

### 1.2 审计的源码范围

- `src/core/providers/codex.ts`
- `src/core/providers/deepseek.ts`
- `src/core/agent-runtime.ts`
- `src/core/workspace.ts`
- `src/core/scheduler.ts`
- `src/core/test-runner.ts`
- `src/core/recovery.ts`
- `src/server.ts`
- `src/core/demo.ts`
- `dashboard/*`

---

## 2. 逐项审计

### 2.1 Codex Provider 是否真正支持真实命令调用？

**状态：🟡 部分完成（机制真实，任务成功被额度阻塞）**

代码事实：

- `src/core/providers/codex.ts:135` 使用真实 CLI：
  ```text
  codex exec --ephemeral --json --sandbox workspace-write -C <workspace> <prompt>
  ```
- 使用 `spawn`（无 shell），解析 JSONL 事件，保留 `codex-events.jsonl`
- 识别 `usage limit` → `quota`，`retryable=false`，任务 Blocked
- 不在代码中复制/读取 `auth.json`，沿用 Codex 自身登录态

运行事实：

- `codex login status` → `Logged in using ChatGPT`
- `demo --provider codex` 真实启动两路 Codex
- 两路都返回：`You've hit your usage limit... try again at Nov 22nd, 2026 6:09 PM`
- 任务 Blocked，attempts=1，没有重试，没有伪造代码

缺口：

- 没有一次成功的 Codex 代码产出，不能算“Codex 独立完成代码任务”
- 没有验证 Codex 在 `workspace-write` 下是否真的只能写 workspace（Windows sandbox 配置为 `elevated`）
- 没有多轮工具调用事件归一化/审查

结论：**Provider 机制已经真实打通，但验收 A/B 未通过。**

### 2.2 DeepSeek Provider 是否支持 API 请求、流式输出和工具调用？

**状态：🟡 部分完成**

代码事实（`src/core/providers/deepseek.ts`）：

- 有真实 `/chat/completions` HTTP POST，Bearer Key
- 读取 `DEEPSEEK_API_KEY`，Key 不落库/不写日志
- 使用一次性的严格 JSON 文件编辑协议：
  ```json
  {"summary":"...","files":[{"path":"src/x.js","content":"..."}]}
  ```
- 能处理 401/402/403/429/5xx，分类 auth/quota/network
- 能读取 claimed 文件、写入 claimed 文件

缺口（明确没有）：

- **没有 `stream: true`**，没有 SSE 逐 token 处理
- **没有 native tool calling / function calling**；模型不能自主读取文件、执行命令、迭代
- 没有 deepseek-reasoner 等模型差异处理
- 没有真实一次成功调用（无 Key）
- 没有验证工具调用能力，因此“支持工具调用”不成立

结论：**可用的“单轮 JSON 补丁 Provider”，不是完整 Agent Runtime Provider。**

### 2.3 Agent 是否能读取、修改、创建项目文件？

**状态：🟢 已完成（受控范围内）**

代码事实：

- `AgentRuntime` 注入 `tools.readFile/writeFile/listFiles`
- `writeFile` 只能写 `workspace.fileClaims` 声明文件
- `WorkspaceManager.writeClaimedFile()` 用 `resolveInside` 防止 `..`/绝对路径
- Codex 在自己的 worktree 内直接编辑；随后控制平面独立跑测试
- DeepSeek/Scripted 通过 `ctx.tools` 写入

运行事实：

- scripted 两个 Agent 分别创建 `src/greet.js`、`src/sum.js`
- Git 分支产生两个真实提交
- 集成后两个测试通过
- 未声明文件测试：`verifyChangedFiles` 会返回 violation，单测通过

缺口：

- Codex 成功路径未验证（额度）
- 没有文件修改前后的完整 diff 快照（目前只有 git status + commit）
- 没有对二进制/大文件/编码的保护

### 2.4 Git Worktree 是否真正实现任务隔离？

**状态：🟢 已完成**

代码事实：

- `createTaskWorktree()`：每个任务 `git worktree add -b agent/<taskId>`
- 路径：`workspaces/<projectId>/<taskId>`
- 集成分支单独 worktree
- 合并只由 `workspace.merge()` 执行

运行证据：

```text
runs/demo_.../fixture                 [main]
workspaces/<project>/integration     [integration]
workspaces/<project>/<taskA>         [agent/taskA]
workspaces/<project>/<taskB>         [agent/taskB]
```

缺口：

- worktree 清理策略未实现（成功/失败都保留）
- 没有合并冲突的自动处理，只抛错/报告
- worktree 不等于 OS 沙箱（见 2.8）

### 2.5 多 Agent 是否能并行执行不同任务？

**状态：🟢 调度层完成；真实 AI 未验证**

代码事实：

- `Scheduler` 并发槽 `concurrency` + 文件声明冲突检查
- `demo.ts` 创建两个独立任务/两个 Agent/两个 worktree
- 单测证明执行时间重叠

运行事实：

- 两个任务 startedAt 相差 214ms
- 执行区间重叠 1601ms
- 两个测试 exit 0

缺口：

- 实际执行的是 `scripted`，不是 AI
- 没有混合 Provider 测试（一个 Codex + 一个 DeepSeek/Scripted）
- 没有“一个 Agent 卡死，其他继续”的端到端测试

### 2.6 测试结果是否真正决定任务能否完成？

**状态：🟢 已完成**

代码事实：

- `runAcceptance()` 执行真实命令，保存 exitCode/stdout/stderr/duration
- `AgentRuntime` 只有测试通过才 `git commit`
- `Scheduler.finish()` 只有 `evidence.testResult.passed === true` 才 Review→Completed
- 单测“没有测试证据不得标记完成”通过

运行事实：

- 两个验收测试 exitCode 0
- 集成测试 exitCode 0
- Codex 失败时没有产生测试/Completed

缺口：

- Review 阶段是瞬时自动完成，没有独立 Reviewer
- 没有“修改测试来通过”的强保护（目前只检查 tests/ 文件变更，未检查测试内容哈希）

### 2.7 异常退出后能否恢复任务？

**状态：🟡 部分完成**

代码事实：

- `recover()`：Running/Testing Run → crashed，Running Task → Ready，默认 paused
- 单测覆盖：Running → Ready、Run crashed
- Checkpoints 存储 phase/summary/gitHead/data

**关键缺口：**

- `recover()` 只在 CLI `resume` 调用；`server.ts` 启动时**没有调用**，Electron 桌面启动也不会自动恢复
- `heartbeatAt` 每 5 秒写入，但 `heartbeatTimeoutMs` 没有实际看门狗使用
- 没有孤儿进程清理（重启后无法确认/杀死旧 Codex 子进程）
- 没有真实断电/崩溃实测
- 没有“恢复后继续执行”的端到端验证，恢复后只是 paused/Ready

结论：**有恢复原语，没有生产可用的自动恢复闭环。**

### 2.8 是否存在进程泄漏、文件冲突和无限重试风险？

**状态：🟡 部分完成，有明确风险**

已缓解：

- `runProcess` 无 shell，超时/abort 时 `taskkill /T /F` 杀进程树
- Scheduler 有 `maxAttempts`；Codex quota 不重试
- 文件声明冲突在计划校验阶段直接拒绝
- 每个任务独立 worktree
- 正常 Demo 后检查：没有项目相关的残留 Node/Electron/Codex 进程

未缓解：

| 风险 | 证据 | 严重度 |
| --- | --- | --- |
| 应用崩溃留下 Codex 子进程 | 只有 `runProcess` 超时会杀树；无 Job Object / 启动清理 | 高 |
| 心跳超时无人处理 | `heartbeatAt` 有写入，`heartbeatTimeoutMs` 未使用 | 高 |
| API 预算无硬限制 | `ProviderUsage` 记录 usage；无 budget 检查/熔断 | 高 |
| 未声明文件检查可被编码绕过 | 只按路径判断，非内容审计 | 中 |
| 测试文件被改 | 只检查 tests/ 路径变更；没有测试文件哈希基线 | 中 |
| 合并冲突 | 抛错停止，无自动回退/报告 UI | 中 |
| 路径/命令白名单不阻止被测代码越界 | 无 OS 级文件系统沙箱；Docker 未启动 | 高 |
| 无限修复 | maxAttempts 有；`repairCycles` 字段未使用，没有 Review/Fix 链 | 中 |

---

## 3. 第二阶段验收标准 A–J 当前状态

| ID | 要求 | 当前状态 | 说明 |
| --- | --- | --- | --- |
| A | DeepSeek 独立完成代码任务 | ❌ 未通过 | 无 Key |
| B | Codex 独立完成代码任务 | ❌ 未通过 | 额度耗尽 |
| C | 两个 AI 同时执行两个任务 | 🟡 部分 | scripted 双 Agent 通过；真实 AI 未通过 |
| D | 一个 AI 开发，另一个审查 | ❌ 未实现 | 没有 Reviewer 执行链 |
| E | 审查发现问题自动退回修复 | ❌ 未实现 | 只有测试失败重试；无 review/fix 任务 |
| F | 测试失败不能通过验收 | 🟢 通过 | 单测 + Runtime 门禁 |
| G | 测试通过后才允许合并 | 🟢 通过 | 集成前要求全部 Completed |
| H | 人为中断 Agent 验证恢复 | 🟡 部分 | 单测 Running→Ready；无端到端/进程清理 |
| I | 模拟上下文预警，验证自动续接 | ❌ 未实现 | 无 token 统计/交接任务 |
| J | 模拟额度不足，不无限重试 | 🟢 通过 | Codex quota 实测 Blocked，attempts=1 |

---

## 4. 与第二阶段目标的差距

### 4.1 必须新增的核心模块

1. **Dynamic Planner**
   - 当前 `demo.ts` 固定两个任务（`src/core/demo.ts:206`）
   - 没有需求分析、工程扫描、任务图生成、验收标准生成
2. **Reviewer / Fixer**
   - `AgentRole` 有类型，但没有 Reviewer/Fixer 执行器
   - Scheduler 的 Review 是瞬时自动 Completed（`scheduler.ts:274-279`）
3. **Context Manager**
   - 只有通用 Checkpoint；没有 token 估算、80% 预警、结构化交接、续接任务
4. **Provider 流式/工具调用**
   - DeepSeek 只有单轮非流式 JSON 补丁
   - 没有统一 SSE/stream 事件模型
5. **Approval / Budget / Process Supervisor**
   - 有 Approval 表结构，没有审批 API/UI
   - 有 usage 记录，没有预算熔断
   - 没有 Job Object/容器级进程隔离
6. **Dashboard 完善**
   - 缺少：AI 模型/上下文/API 费用/当前修改文件/暂停恢复取消/审批入口

### 4.2 不需要推翻的部分

以下模块可保留并扩展：

- `StateStore` 的任务/事件/检查点模型
- `Scheduler` 的依赖/并发/文件声明框架
- `WorkspaceManager` 的 worktree 创建/合并
- `test-runner` 的真实测试证据
- `Provider` 接口与 Codex/DeepSeek 适配器骨架
- Electron + Dashboard 壳

---

## 5. 风险等级与建议

| 风险 | 等级 | 建议 |
| --- | --- | --- |
| 无真实模型 Key/额度 | 阻塞 | 先配置 DeepSeek Key；等 Codex 额度恢复；否则只能做无模型基础设施 |
| 无 Planner | 高 | 先定义 TaskGraph JSON Schema + 校验，再实现 Prompt |
| 无 Reviewer/Fixer | 高 | 增加 ReviewTask/RepairTask 与独立 worktree |
| 无上下文续接 | 高 | 以 token 估算 + checkpoint + handoff 独立任务实现 |
| 无 Job Object | 高 | Windows 使用 Job Object + 受限命令；Docker 作为可选 |
| 无预算熔断 | 高 | 调用前检查每日/单任务预算；超额 Blocked |
| 恢复未接入启动 | 高 | server/desktop 启动最早期执行 recover，降为 paused |
| 测试可被篡改 | 中 | 测试文件哈希基线 + 禁止修改测试；Review 检查 |
| worktree 不清理 | 中 | 成功合并后保留 N 天，失败保留；定期清理脚本 |

---

## 6. 审计结论

1. 现有工程不是空壳：调度、worktree、真实测试、事件、Dashboard 都有可运行证据。
2. 但它也**不是第二阶段要求的多 AI 自动编程平台**：缺少 Dynamic Planner、Reviewer/Fixer、上下文续接、预算/审批/Job Object。
3. 真实 AI 验收 A/B/D/E/I 全部未通过；F/G/J 已通过；C/H 部分通过。
4. 下一阶段不能在缺少真实 Provider 的情况下宣称完成；必须先解决 Key/额度，再按模块实现。

> 本轮没有修改任何核心代码。第二阶段实施顺序、任务依赖、验收门槛见 `PHASE2_PLAN.md`。
