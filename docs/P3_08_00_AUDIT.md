# P3-08-00 项目基线审计

审计时间：2026-11-21
实际检查：

```text
HEAD = cfb0b01
branch = main
worktree = clean
```

本阶段只读审计，未修改业务代码。

## 1. 环境

```text
DEEPSEEK_API_KEY = true
DASHSCOPE_API_KEY = true
OPENAI_API_KEY = false
Codex login = true
Codex quota = unknown
```

ModelRegistry：

```text
DeepSeek  Online   quota ok
Qwen      Online   quota ok
Codex     Online   quota unknown
OpenAI    Blocked
```

Codex quota unknown 时不被自动候选选择，这是正确行为。

## 2. P3-07 已有能力

| 模块 | 状态 | 证据 |
| --- | --- | --- |
| Qwen Commander | 真实可用 | Qwen 规划/Review |
| DeepSeek Provider | 真实可用 | P2-13 |
| Qwen Provider | 真实可用 | 预检 + 开发 |
| Dual model parallel | 真实通过 | Qwen/DeepSeek 各任务，233ms |
| 双向交叉审查 | 真实通过 | cross_model |
| DeepSeek → Qwen 接管 | 真实通过 | Handoff/checkpoint |
| 80% 上下文续接 | 真实通过 | 125.6%/168.8% actual |
| ModelRegistry/Router | 完成 | 单测 |
| Scheduler/AgentRuntime | 完成 | worktree/测试 |
| ReviewGate/Fixer | 完成 | findings + human approval |
| Dashboard DAG/时间线 | 完成 | 10/10 |
| Codex 接入准备 | 接口完成 | 未真实额度验收 |

测试基线：

```text
npm test = 72/72
dashboard = 10/10
visual = 14/14
restart = 12/12
```

## 3. 现有能力边界

### 长时间运行

`OrchestrationService` 已有：

- create 立即返回 runId；
- 后台执行；
- SSE；
- pause/resume/cancel；
- 单 run 超时；
- recover interrupted；
- 持久化 OrchestrationRun。

缺失：

- 多项目/多 Run 持续任务队列；
- 自动领取下一个 Ready 任务；
- 连续开发模式/批量模式；
- 队列级并发限制与预算闸门；
- 空闲自动检查待办任务；
- 队列持久化与重启恢复。

### Agent 健康

已有：

- Scheduler watchdog/heartbeat；
- run 状态/检查点；
- JobKeeper（Windows Job Object）；
- ConPTY 独立终端。

缺失：

- 统一 AgentHealthMonitor；
- Starting/Running/Idle/Paused/Stalled/Failed/Recovering/Completed/Blocked 状态；
- 长任务正常耗时与死机区分；
- 心跳/进度/Provider 响应统一暴露；
- Dashboard 心跳展示。

### 预算

已有：

- BudgetManager daily/per-task/task calls/repair。
缺失：

- 单 Run 预算；
- 单模型预算；
- 预算预警；
- 预算耗尽自动暂停队列；
- 最大接管次数/最大并发配置。

### 自动恢复

已有：

- FailureHandler；
- AgentHandoffCoordinator；
- DeepSeek → Qwen 真实接管；
- 80% 上下文续接。

缺失：

- Qwen → DeepSeek 真实接管验收；
- Codex 相关接管（Blocked）；
- Agent 进程崩溃/心跳真实注入；
- 长期多 Run 故障恢复。

### 质量控制

已有：

- Developer 不能 review 自己；
- 不同 Provider Reviewer 优先；
- Critical/High 阻止；
- Fixer + 最大修复；
- Integrator 重新测试。

缺失：

- 独立 Final Reviewer 阶段；
- 质量门槛在 Run 队列层面的最终状态。

### Dashboard

已有：

- 模型状态、Qwen、DAG、并行时间线、Handoff、token/cost unknown。

缺失：

- 队列、健康、预算剩余、审批队列的完整展示；
- 全局长运行状态。

### 安全

已有：

- Token 不在 URL；
- Worktree/path guard；
- JobKeeper；
- ConPTY；
- 审批。

需要继续：

- 普通 runProcess suspended launcher 竞态；
- 低权限/AppContainer/VM；
- 明确路径边界不等于 OS 沙箱。

## 4. 本阶段策略

不重建已有模块：

1. 在 OrchestrationService 上增加持久化 RunQueue；
2. 增加 AgentHealthMonitor（基于 Store/run/checkpoint/heartbeat）；
3. 扩展 BudgetManager 的 run/model 预算与预警；
4. 复用 FailureHandler/HandoffCoordinator 做 Qwen→DeepSeek 真实接管；
5. Dashboard 增加队列/健康/预算；
6. Codex 保持 Blocked；
7. 新增测试与真实 AI 证据。

## 5. 结论

平台已经有稳定的双模型真实闭环。P3-08 应重点补“队列/健康/预算/更长期恢复”，而不是重写 Planner/Scheduler/AgentRuntime。

Codex 与 GPT 真实验收仍 Blocked。
