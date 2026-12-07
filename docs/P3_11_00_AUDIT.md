# P3-11-00 基线审计

审计时间：2026-11-21
实际基线：

```text
HEAD = 68545cb
branch = main
worktree = clean
Supervisor PID = 37796
```

本阶段只读审计，未修改业务代码。

## 1. 当前架构事实

### 进程模型

- Supervisor 是唯一 Node 进程（`src/supervisor-main.ts`）；
- `AutonomousOrchestrator` / `Scheduler` / `AgentRuntime` 都在 Supervisor 内；
- Qwen/DeepSeek 是 HTTP Provider，不是独立进程；
- DeepSeek/Qwen 没有独立 Worker PID；
- ConPTY 终端是独立进程，但不是 AgentRuntime 进程；
- `SuspendedLauncher.exe` 只服务普通一次性命令，不适合承载长生命周期 Agent。

### Store 所有权

`StateStore` 只有一个写者（Supervisor）：

- tasks/runs/agents/workspaces/usage/checkpoints/reviews/handoffs；
- 在 Worker 内直接打开同一 Store 会破坏单写者模型。

## 2. 必须保留

1. Qwen 唯一总指挥；
2. Qwen 规划/拆分/分配/调度/协调；
3. DeepSeek 执行 Agent；
4. Codex 执行 Agent（额度恢复后）；
5. ExecutionRouter 不覆盖 Qwen providerLocked；
6. 不把 Qwen 默认降级成普通 Developer；
7. ReviewGate / Final Reviewer / Integrator / BudgetManager / Handoff；
8. Docker 无关的 Windows 真实进程/Job。

## 3. 现有可复用

| 模块 | 复用方式 |
| --- | --- |
| `OrchestrationService` | 保持 Run/队列/SSE |
| `Scheduler` | Supervisor 调度 DAG |
| `AgentRuntime` | 提取 TaskExecutor，父/子分工 |
| `WorkspaceManager` | 创建 worktree、文件声明 |
| `BudgetManager` | Supervisor 单点预算 |
| `ReviewGate`/Final Reviewer | Supervisor |
| `FailureHandler`/Handoff | Supervisor |
| `SuspendedLauncher` | 启动模式参考 |
| `JobKeeper` | Job 查询/已有实现参考 |
| `AgentHealthMonitor` | 读取 Store 的 Worker 元数据 |

## 4. 核心设计约束

### Worker 进程职责

Worker 承载：

- Provider HTTP 调用；
- 文件写入（只限 claim）；
- 任务测试；
- Git 提交；
- 心跳、阶段、usage 上报。

Supervisor 承载：

- Store 单写；
- 任务规划（Qwen）；
- 调度/并发；
- Budget 全局闸门；
- Review/Final Review；
- Handoff/接管；
- Worker 生命周期和恢复。

### 不能做

- Worker 直接写 Store；
- Worker 自行选择 Provider 绕过 Qwen/ExecutionRouter；
- Worker 直接启动其他 Worker；
- Worker 访问其他 worktree；
- 用 Provider timeout 冒充进程 kill；
- 用短时长测试冒充 2 小时 soak。

## 5. 现有缺口

| 缺口 | 影响 |
| --- | --- |
| 无 Worker PID/Job | 不能真实 kill 独立 Agent |
| 无 Worker 协议 | 无法独立启动/暂停/终止/重启 |
| Worker 心跳不存在 | 不能做进程级健康 |
| 无 Worker 恢复 | Supervisor 崩溃后无法精确续接 |
| Run.pid 空 | Health/Dashboard 无法显示 Agent PID |
| 无 2 小时 soak | 长期可靠性未验证 |

## 6. 关键风险

1. 提取 TaskExecutor 可能回归已有 DeepSeek/Qwen、Review/Fixer、Context；
2. Worker 写 Store 造成状态覆盖；
3. 两次 Worker 启动同一任务；
4. 双提交/双 Fixer；
5. Windows Job 父进程退出后子进程孤儿；
6. Worker 崩溃时未提交 diff 丢失；
7. Codex quota unknown 不得自动选择；
8. 2 小时 soak 消耗 API 预算。

## 7. 结论

P3-11 应采用 **增量 Worker 化**：

1. 先协议/生命周期/单 Worker；
2. 再提取 TaskExecutor；
3. 再做真实进程 kill/恢复；
4. 最后 soak。

不能在未确认计划前一次性重写 AgentRuntime/Orchestrator。
