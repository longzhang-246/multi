# P3-09-00 生产级稳定性基线审计

审计时间：2026-11-21
实际基线：

```text
HEAD = a824fa9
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

## 2. P3-08 已有实现

| 能力 | 状态 | 证据 |
| --- | --- | --- |
| RunQueue 持久化/优先级/并发/连续 | 已实现 | tests/run-queue |
| AgentHealthMonitor | 已实现 | tests/agent-health |
| Run/Model 预算 | 已实现 | tests/budget-manager |
| DeepSeek→Qwen 双向接管 | 真实通过 | P3-08 evidence |
| Dashboard DAG/健康/队列 | 已实现 | 11/11 |
| ReviewGate / Fixer / Integrator | 已有 | 72→76 tests |

最近已知测试：

```text
npm test = 76/76
dashboard = 11/11
visual = 14/14
restart = 12/12
```

本阶段开始前未重新运行；将在各阶段回归。

## 3. 关键审计结论

### P3-09-01 普通命令安全启动

现状：

`src/core/exec.ts`：

- `spawn` 正常创建子进程；
- 随后 `JobKeeper.assign(childPid)`；
- 存在短暂“已运行但尚未加入 Job”的竞态。

缺失：

- CREATE_SUSPENDED launcher；
- assign 成功后才 ResumeThread；
- launcher 失败立即 kill；
- Node 不提前 READY；
- 普通命令真实 Windows 测试。

ConPTY 已有 suspended host，但普通 runProcess 未复用同机制。

### P3-09-02 进程健康

已有 `AgentHealthMonitor`：

- Idle/Running/Stalled/Failed/Completed；
- 无 heartbeat 不误判。

缺失：

- PID 是否存在；
- 进程退出/退出码；
- Job 是否存活；
- Provider 请求状态；
- ProcessCrashed / ProviderFailed / Recovering 细化；
- 最后输出时间。

### P3-09-03 真实故障

已有：

- timeout 双向跨模型接管；
- checkpoint/diff/tests/usage/Handoff。

缺失：

- Agent PID 被杀；
- 心跳停止；
- Supervisor 异常重启；
- Job 存活检测。

### P3-09-04 预算自动暂停

已有：

- BudgetManager daily/task/run/model；
- 预警；
- RunQueue。

缺失：

- RunQueue 启动前预算检查；
- 预算耗尽自动暂停队列；
- 人工增加预算后恢复；
- 审计事件。

### P3-09-05 Final Reviewer

现状：

- Cross Reviewer + Fixer + Integrator Test；
- Integrator Gate 是最终合并门槛。

缺失：

- 独立 Final Reviewer；
- 全最终 diff 审查；
- Critical/High 与未解决 findings 汇总；
- 无独立 Reviewer 时 Blocked。

### P3-09-06 两小时 soak

未执行。不能报告通过。

### P3-09-07 Supervisor 恢复

已有：

- restart 12/12；
- interrupted assessment/recover；
- OrchestrationService recover。

仍缺：

- 真实运行中 Supervisor kill/restart；
- 未完成任务 checkpoint 恢复；
- 不重复 Fixer/Agent 的长期验证。

### P3-09-08 Dashboard

已有：

- 模型/健康/队列/DAG/接管。

缺失：

- PID、Job、最后输出、故障分类、预算暂停、Final Reviewer、soak、Supervisor recovery。

## 4. 本阶段复用策略

禁止重建：

- RunQueue；
- AgentHealthMonitor；
- BudgetManager；
- FailureHandler/HandoffCoordinator；
- ReviewGate/Integrator；
- Orchestrator/Scheduler/AgentRuntime；
- Dashboard/Supervisor/ConPTY。

## 5. 结论

P3-09 的主要工作不是新增 AI，而是：

1. Windows suspended launcher；
2. 进程/Job/Provider 健康；
3. 真实故障注入；
4. 预算队列闸门；
5. Final Reviewer；
6. 压力测试与恢复审计。

Codex 保持 quota unknown，不能参与真实验收。
