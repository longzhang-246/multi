# Autonomous Development Orchestrator

> 目标：把 Planner、Scheduler、AgentRuntime、ReviewGate、ContextManager、Provider 连成一条**真实执行**的开发闭环。
> 状态：编排框架与测试工程已跑通；**真实 AI 验收仍被 Provider 阻塞，未伪造成功**。

## 1. 已实现的完整流程

`src/core/orchestrator.ts` → `AutonomousOrchestrator.run(projectId, goal)`：

1. 接收 goal；
2. 选择真实 Provider（DeepSeek/Codex）；没有就阻塞；
3. Planner 扫描工程并生成计划（规则模式或 AI Planner）；
4. 过滤 integrator，materialize worker DAG；
5. 分配不同 Developer Agent；
6. Scheduler 并行执行互不冲突任务；
7. AgentRuntime 创建 worktree、调用 Provider、写代码、跑 acceptance；
8. 独立 Reviewer 审查（确定性第一层；可选 AI Reviewer）；
9. Tester 由 AgentRuntime 的 acceptance 真实执行；
10. Review 失败创建 Fixer 任务；
11. Scheduler 运行 Fixer；
12. Fixer 后重新 Review + Test；
13. 达到最大修复轮次停止，不无限循环；
14. 所有叶子任务 Review + Test 通过后才进入 Integrator；
15. Integrator 创建 integration worktree、合并分支、跑集成测试、提交；
16. 生成 report（任务/Agent/Review/测试/Handoff/Git commit/并行证明）。

每一步都有 store event、run artifact、test result、report 或 git commit。

## 2. 真实 / 非真实边界

- `requireRealProvider` 默认 `true`；
- 没有真实 Provider 时，在**创建任务/执行 Agent 前**返回 blocked；
- `providerOverride='scripted'` 只有测试选项 `allowScriptedForTests` 才能使用；
- report 明确 `realAi=false`、`provider='scripted'`；
- `npm run autonomous:demo` 使用 scripted，用于验证编排框架，**不是 AI 成功统计**；
- 当前 Codex 额度耗尽、DeepSeek 无 Key；真实 AI 验收未完成，不能用 scripted 冒充。

## 3. AI Planner / Reviewer

- `src/core/ai-planner.ts`
  - `DeepSeekPlanningClient`：真实 `/chat/completions`，无 Key 抛 `AiUnavailableError`；
  - `DeepSeekPlanner`：要求严格 JSON DAG，校验 fileClaims；
  - `DeepSeekReviewer`：输入真实 `git diff`，输出结构化 `{approved,issues}`；
- `plannerMode='ai'` 且没有 `aiPlanner` → blocked，不回退规则冒充 AI；
- `reviewerMode='ai'` 且没有 `aiReviewer` → blocked；
- AI Reviewer 结果写入 `reviews`，并影响 `canMerge`；
- 确定性 Reviewer 保留为第一层检查（测试通过、文件声明、eval/硬编码密码等）。

## 4. 真实测试工程

`test-projects/autonomous-calc`：

- `src/add.js`、`src/multiply.js`
- `tests/add.test.js`、`tests/multiply.test.js`
- `npm test` / `node --test`

验收脚本 `npm run autonomous:demo`：

- Planner 拆出两个模块任务；
- 两个 Developer 并行（scripted 1.2s，start delta 报告记录）；
- add 任务写入带 `eval` + 硬编码密码的预设错误；
- 两个任务测试都通过（错误是逻辑/安全问题，不是测试失败）；
- 确定性 Reviewer 发现 `src/add.js` 的 eval/密码问题；
- Fixer 真实修复；
- Reviewer 再审查通过；
- Tester 真实运行测试；
- Integrator 合并 add/multiply 分支，运行集成测试并生成 Git commit；
- report + orchestrator log + git log 保存。

## 5. A–J 状态

| 项 | 状态 |
| --- | --- |
| A Planner 真实拆解 | ✅ 规则 Planner 真实拆解；AI Planner 代码存在但无 Key，不能标 AI |
| B 两个真实 AI Agent 独立开发 | ❌ 无真实 Provider；scripted 仅框架测试 |
| C 两个 Agent 并行 | ✅ scripted 框架测试，report.parallel 记录 start delta |
| D Reviewer 发现预设错误 | ✅ 确定性 Reviewer 发现 eval/密码；AI Reviewer 代码存在但无 Key |
| E Fixer 真实修复 | ✅ 框架测试，Fixer 任务真实写文件 |
| F Tester 真实测试 | ✅ node --test 真实退出码 |
| G Review+Test 通过才合并 | ✅ Integrator Gate |
| H 上下文真实续接 | ✅ ContextManager + AgentRuntime 续接测试（使用真实 usage 数值的测试 Provider；不是 AI） |
| I 自动到完成/失败 | ✅ 成功/阻塞/修复上限路径 |
| J 日志/差异/测试/Git | ✅ report、orchestrator.log、test results、branch/commit |

**结论：编排器和测试框架完成；B/AI Planner/AI Reviewer 的真实 AI 验收被 Provider 阻塞。**

## 6. 证据

- `docs/evidence/autonomous-demo-report.json`
- `docs/evidence/autonomous-orchestrator.log`
- `docs/evidence/autonomous-demo-git.txt`
- `tests/orchestrator.test.ts`
- `tests/ai-planner.test.ts`
- `tests/context-continuation.test.ts`
- `npm test` 59/59
- `npm run autonomous:demo` exit 0

## 7. 已知限制

- 真实 AI 仍不可用；没有把 scripted 结果计入 AI 成功。
- 编排器当前 API 是同步长请求；长任务应改为后台 run + SSE（下一阶段）。
- AI Reviewer 的 diff 截断 120k，超长 PR 需要分块。
- 修复轮次/时间/预算已有 Gate，但 API 预算对 AI Reviewer/Planner 调用还未单独计费。
- 低权限文件沙箱/VM 尚未实现；高风险任务仍不能称为完整沙箱。
