# P3-14 三模型协作实施计划

## 0. 前置

基线：`37caa9d`，审计：`P3_14_ARCHITECTURE_AUDIT.md`。
本计划需人工确认后才进入代码实施；不修改 Qwen Commander。

## 1. 任务 DAG

```text
P3-14-00 审计（完成）
  ├→ P3-14-01 三模型并行（Qwen/DeepSeek/GPT；Codex 条件）
  ├→ P3-14-02 三模型交叉审查矩阵
  ├→ P3-14-03 三模型接管
  ├→ P3-14-04 Worker 独立进程化
  ├→ P3-14-06 成本控制
  └→ P3-14-07 Dashboard
        ↓
P3-14-05 稳定性/2h soak（依赖 01/03/04）
        ↓
P3-14-08 最终验收与 V1.0 候选
```

## 2. 分阶段任务与唯一编号

### P3-14-01 三模型并行

- 01A Qwen plan 增加 `executor: codex`，但 quota unknown 不自动选择；
- 01B 支持三任务 concurrency=3；
- 01C 每个任务独立 worktree/branch/log/usage/tests；
- 01D Scheduler 三路 file claim 冲突；
- 01E 三模型并行真实 Run（DeepSeek/GPT/Qwen；Codex 可选）。

验收：

- 3 任务真实启动时间有重叠；
- 独立 worktree 路径；
- 无同文件并发修改；
- 任一任务失败不取消其他任务；
- Integrator 组装最终测试。

### P3-14-02 三模型交叉审查矩阵

- 02A DeepSeek→GPT；
- 02B GPT→Qwen；
- 02C Qwen→DeepSeek；
- 02D 三路径 findings schema；
- 02E Critical/High 阻止；
- 02F Fixer 后复审；
- 02G 独立 Final（含 GPT）。

验收：

- 正常 + 密码/eval/逻辑错误负例；
- 原始 Reviewer response；
- 不降低严重性。

### P3-14-03 三模型自动接管

- 03A DeepSeek→GPT/Qwen；
- 03B GPT→DeepSeek/Qwen；
- 03C Qwen→DeepSeek/GPT；
- 03D 保存 checkpoint/diff/tests/usage；
- 03E Handoff；
- 03F 原 worktree 串行续接；
- 03G 接管后 Review/Test/Final/Integrate。

Codex 方向保留接口，quota unknown 标 BLOCKED。

### P3-14-04 Worker 独立进程化

- 04A `MDC_WORKER_MODE=inprocess|worker`，默认 inprocess/legacy；
- 04B Worker 协议承载 TaskExecutor；
- 04C 真实 PID + Job；
- 04D heartbeat/phase/usage/checkpoint；
- 04E pause/resume/cancel；
- 04F 崩溃检测/重启；
- 04G Worker 崩溃 Handoff；
- 04H Supervisor 崩溃恢复；
- 04I legacy 回滚。

验收：

- 真实进程 kill；
- 孤儿 0；
- 不重复任务/commit；
- 不影响现有 DeepSeek/Qwen/GPT 正常路径。

### P3-14-05 稳定性与 soak

- 05A 单 Worker 崩溃；
- 05B 两 Worker 中一个崩溃；
- 05C 三 Worker 中一个崩溃；
- 05D Supervisor kill/restart；
- 05E Windows 重启恢复评估；
- 05F heartbeat stop；
- 05G Provider timeout；
- 05H 80% 上下文续接；
- 05I 预算耗尽暂停；
- 05J 2 小时 soak（独立工程，预算上限）。

### P3-14-06 成本控制

- 06A 低成本模型优先；
- 06B GPT 只用于复杂/安全；
- 06C 避免重复读全项目；
- 06D Handoff 最小上下文；
- 06E 缓存分析；
- 06F max output tokens；
- 06G run/daily/model 预算；
- 06H 预警/暂停；
- 06I 真实 token/cost/unknown。

### P3-14-07 Dashboard

- 07A 三模型实时状态；
- 07B 并行甘特；
- 07C Worker PID/Job/Health；
- 07D 文件分配；
- 07E Cross/Final/Fixer；
- 07F Handoff/Checkpoint；
- 07G token/cost/unknown；
- 07H 预算剩余；
- 07I 恢复记录。

### P3-14-08 最终验收

- 三模型并行；
- 三向交叉；
- 六向接管（Codex Blocked）；
- Worker 化；
- 8 类故障；
- 2h soak；
- Dashboard；
- Git/Key scan。

## 3. 当前可直接复用

- Orchestrator / QwenCommander；
- DeepSeek/Qwen/GPT Provider；
- GptReviewer；
- Scheduler；
- AgentRuntime/TaskExecutor；
- ReviewGate/Final Reviewer/Integrator；
- HandoffCoordinator/FailureHandler；
- BudgetManager/RunQueue；
- WorkerHost PoC；
- Dashboard。

## 4. 必须修改的模块

- QwenCommander：executor 增加 codex 条件，不改变 Commander；
- Orchestrator：三维调度、Worker adapter、Final Audit；
- Scheduler：三并发/claim 锁；
- AgentRuntime：Worker 模式/父 worktree；
- TaskExecutor：Worker 协议；
- HandoffCoordinator：GPT/Codex 候选；
- ModelRegistry：Codex quota gate；
- Dashboard：Worker/成本。

## 5. 新增模块

- `src/core/worker/worker-protocol.ts`；
- `src/core/worker/worker-runtime.ts`；
- `WorkerHost` 完整控制协议；
- `worker-evidence`/raw trace；
- 三模型 coverage scripts。

## 6. 预计风险

- Worker 化回归；
- API 成本放大；
- Codex quota；
- GPT 空 content/truncated；
- 双写 Store；
- 重复 Fixer/commit；
- 长时 soak 资源；
- 历史证据覆盖。

## 7. 回滚

- `MDC_WORKER_MODE=inprocess`（默认）；
- `MDC_TASK_EXECUTOR=legacy`；
- `fixerProvider` 不设置；
- ExecutorRouter 不自动选 GPT/Codex；
- 每阶段独立 Git commit；
- 旧文件/旧路径保留。

## 8. 真实 API 测试方案

- 独立 `test-projects/*`，不复用正式项目；
- 每次唯一 Run ID/evidence dir；
- 真实 Qwen/DeepSeek/GPT；Codex 只做 quota gate；
- 失败保留 raw/stack/diff/tests/usage；
- 不把 Provider 连接当完整开发；
- 不把单测当真实进程/并行/soak。

## 9. 成本控制初值

```text
dailyCostUsd = 5
dailyCalls = 100
maxCallsPerTask = 20
maxOutputTokens = 256（GPT 默认）
GPT Reviewer = 1024（避免 reasoning 吃掉全部）
```

费用无法核算 → unknown。

## 10. 实施顺序

1. P3-14-01 三模型并行；
2. P3-14-02 交叉矩阵；
3. P3-14-03 接管；
4. P3-14-04 Worker；
5. P3-14-05 soak；
6. P3-14-06/07 成本/Dashboard；
7. P3-14-08 最终验收。

等待人工确认后再修改生产代码。
