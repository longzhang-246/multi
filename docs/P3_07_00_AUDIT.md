# P3-07-00 项目基线审计

审计时间：2026-11-21
实际基线：

```text
HEAD = 42f6acb
branch = main
worktree = clean
```

本次只读审计，未修改代码。

## 1. 环境

```text
DEEPSEEK_API_KEY = true
DASHSCOPE_API_KEY = true
OPENAI_API_KEY = false
Codex login = true
Codex quota = unknown
```

Supervisor：运行中，ModelRegistry：

```text
DeepSeek  deepseek-chat  Online   quota ok
Qwen      qwen-max       Online   quota ok
Codex     codex-cli      Online   quota unknown
OpenAI    gpt-4o-mini    Blocked
```

## 2. 已有完成度

| 模块 | 状态 | 真实证据 |
| --- | --- | --- |
| DeepSeek Provider | 完成 | P2-13 真实闭环 |
| Qwen Provider | 完成 | P3-06 真实预检/调用 |
| Qwen Commander | 真实可用 | Qwen 规划、Review、跨模型 |
| ModelRegistry | 完成 | API `/api/models` |
| ExecutionRouter | 完成 | 自动/指定策略，单测 |
| Scheduler | 完成 | DAG/并发/取消 |
| AgentRuntime | 完成 | worktree、测试、usage |
| Worktree 隔离 | 完成 | 每任务独立分支/worktree |
| ReviewGate | 完成 | 结构化 findings、Fixer |
| FailureHandler | 完成 | timeout/quota/auth 分类 |
| AgentHandoffCoordinator | 完成 | DeepSeek→Qwen 真实接管 |
| BudgetManager | 完成 | actual/unknown、preflight |
| ContextManager | 完成 | 真实 80% 续接 |
| Dashboard | 部分完成 | Qwen/模型/handoff，缺完整 DAG/时间线 |
| Supervisor / ConPTY | 完成 | 独立终端、JobKeeper |
| Codex 接入 | 接口完成 | 未真实额度验收 |

## 3. 真实 AI 证据

已真实通过：

- DeepSeek 单模型完整闭环；
- Qwen 真实预检；
- Qwen Commander review；
- DeepSeek → Qwen 跨模型接管；
- 真实 80% 上下文续接。

Blocked：

- Codex 真实开发/接管；
- GPT；
- 三模型并行。

## 4. 本阶段关键差距

### 4.1 双模型任务分配

当前 Qwen Commander 规划后，Orchestrator 在 materialize 前会把所有任务 provider 覆盖为单一 `providerKind`，随后 ExecutionRouter 再按 auto 选模型。

结果：

- Qwen 的“任务分配”没有作为显式 Provider 约束保存；
- 双模型并行可能都落到同一模型；
- 无法稳定证明 Qwen 与 DeepSeek 各执行一个模块。

需要：

- 保留 Commander 的 executor 分配；
- 允许任务 provider 锁定；
- 仍是同一套 ExecutionRouter/Scheduler，不新建调度器。

### 4.2 双模型并行证明

现有 Scheduler/AgentRuntime 支持独立 worktree/并行，但缺少一个明确的双模型并行验收脚本：

- Qwen Commander 分配；
- DeepSeek/Qwen 各一个任务；
- 并行开始时间/独立分支/独立测试；
- 汇总 Review/Integrator。

### 4.3 交叉审查

已有 `reviewerForTask` 会选择不同 Provider，但尚未提供双向真实验收报告：

- DeepSeek Developer → Qwen Reviewer；
- Qwen Developer → DeepSeek Reviewer；
- Critical/High 阻止、Fixer 重审。

### 4.4 Dashboard

已有：

- 三/四模型状态；
- modelRoutes；
- failure Handoff 时间线；
- metrics。

缺少：

- 任务 DAG 可视化；
- 并行时间线；
- 每个 Agent 的终端入口集中面板；
- Review/Fixer 时间线；
- 费用/token 分模型聚合的完整展示。

### 4.5 Codex

- Provider、Reviewer、Registry、Router 接口存在；
- `quota unknown` 被自动候选排除（正确）；
- 未真实执行 Codex；
- 需要接入准备报告，不得标真实通过。

## 5. 可复用模块

禁止重建：

- ModelRegistry；
- ExecutionRouter；
- QwenCommander；
- Scheduler/AgentRuntime；
- ReviewGate；
- FailureHandler/AgentHandoffCoordinator；
- BudgetManager/ContextManager；
- Dashboard/Supervisor/ConPTY。

## 6. 结论

P3-06 真实能力已经扎实，P3-07 不需要重写执行引擎。

本阶段重点：

1. 保留 Commander 的 Provider 分配（任务锁定）；
2. 真实 DeepSeek + Qwen 并行；
3. 双向交叉审查；
4. Dashboard DAG/时间线；
5. Codex 接入准备审计（不冒充）。

Codex 真实额度验收仍为 Blocked。
