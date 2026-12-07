# P3-00 项目基线审计

> 后续进展：P2-13 真实 DeepSeek 闭环已通过（见 `docs/P2_13_REAL_DEEPSEEK_ACCEPTANCE.md`）；GPT 仍因无 OpenAI Key 而 Blocked。

审计时间：2026-11-21（Asia/Shanghai）
Git 基线：`a1a166e`
审计方式：只读；未修改代码。

## 1. Git

```text
HEAD = a1a166e
branch = main
worktree = clean
```

最近提交：

```text
a1a166e chore(deepseek): real API preflight evidence
9975945 test: final security, recovery and token evidence
0be728f fix(security): move tokens off URLs and add safe interrupted-run recovery
54ce681 test: refresh autonomous orchestration evidence
18911df feat(orchestrator): background runs, budget ledger and streaming context
```

## 2. 环境与 Provider

```text
DeepSeek 用户环境变量 = true
OpenAI 用户环境变量 = false
Supervisor PID = 25556
Supervisor URL = http://127.0.0.1:52085
DeepSeek health = available/authenticated true
Codex health = available/authenticated true（登录状态，额度未验证）
Scripted = 可用但仅测试
```

真实预检证据：`docs/evidence/deepseek-preflight-report.json`（HTTP 200，真实 marker，65/18 tokens）。

## 3. 现有模块

| 模块 | 文件 | 状态 |
| --- | --- | --- |
| Provider 接口 | `src/core/types.ts` | 已存在 |
| DeepSeek Provider | `src/core/providers/deepseek.ts` | 真实 HTTP、JSON 文件协议、usage |
| Codex Provider | `src/core/providers/codex.ts` | CLI、quota 失败会真实返回 |
| Scripted Provider | `src/core/providers/scripted.ts` | 仅测试 |
| AI Planner | `src/core/ai-planner.ts` | DeepSeek JSON Planner + DeepSeek Reviewer |
| Codex Reviewer | `src/core/codex-reviewer.ts` | 已写，未额度验证 |
| Orchestrator | `src/core/orchestrator.ts` | Planner→Scheduler→Review→Fix→Integrate |
| Background Run | `src/core/orchestration-service.ts` | runId、SSE、pause/resume/cancel/timeout/recovery |
| Scheduler | `src/core/scheduler.ts` | DAG、并发、看门狗、task scope、取消 |
| AgentRuntime | `src/core/agent-runtime.ts` | worktree、Provider、测试、usage、Handoff |
| BudgetManager | `src/core/budget-manager.ts` | actual/unknown、preflight、usage ledger |
| ContextManager | `src/core/context-manager.ts` | actual/estimated/not_tracked、80% 预警、checkpoint/续接 |
| ReviewGate | `src/core/review.ts` | 独立 Reviewer、文件声明、安全检查、Fixer、canMerge |
| Dashboard | `dashboard/` | 后台 Run 面板、审批、Agent/终端 |
| Supervisor | `src/supervisor-main.ts` | detached Node；port/token state |
| 真实预检 | `scripts/deepseek-preflight.js` | 最小请求、usage、预算 |
| 恢复 | `src/core/orchestration-service.ts` | assessment + recoverRun + 重启测试 |

## 4. 现有能力边界

已完成：

- 真实 DeepSeek 最小 API 预检；
- 真实 usage / budget preflight；
- 后台 Run + SSE + pause/resume/cancel/timeout；
- interrupted run 的 assessment + recovery；
- token 不进入 URL/SSE query/access log；
- ReviewGate 独立审查、Fixer、最大修复轮数；
- Context actual/estimated/untracked 与续接。

未完成：

- 真实 DeepSeek 完整 Planner→Developer→Reviewer→Fixer→Tester→Integrator 闭环；
- 真实三 AI / GPT Supervisor（OpenAI Key 不存在）；
- Codex 额度恢复后的异模型协作；
- GPT 主控 Dashboard；
- 低权限文件系统/VM；
- 普通命令 suspended launcher、TLS。

## 5. 本轮开发策略

1. 先完成 P2-13 真实 DeepSeek 完整闭环，使用独立测试工程，不碰正式项目；
2. 再补 GPT Supervisor 接口：无 Key 只能显示未配置/Blocked，不能伪造在线；
3. 不删除现有模块，不覆盖历史提交；
4. 新功能使用独立分支 `p3-real-ai`，每个模块测试后提交。

## 6. 结论

项目已有真实 DeepSeek 调用路径和完整编排骨架；下一步风险不在“能否调用 API”，而在真实 Planner/Developer/Reviewer 输出是否稳定、能否形成真实代码、Review、Fix、测试、合并证据。

**P3-00 审计通过，不修改现有代码。**
