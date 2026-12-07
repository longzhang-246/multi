# CODEX_HANDOFF_BACKLOG

本文件记录 Din 开发中未能闭环、需要更强模型/独立审查的遗留任务。  
状态严格区分：NOT_IMPLEMENTED / NOT_RUN / PARTIAL / FAILED / REAL_PASS。

## 1. C1 四模型执行闭环

状态：**PARTIAL**

- 分支：`p3-14-06-c1-2e-planner-success`
- HEAD：`73c0556`
- 相关源码：`src/core/orchestrator.ts`、`src/core/agent-runtime.ts`、`src/core/cost-policy.ts`、`src/core/providers/*`
- 已通过：
  - DeepSeek/GPT/Qwen Adapter 本地测试；
  - Planner localhost TCP HTTP + Usage 归属；
  - CostPolicy 预算、Provider/model 锁定；
  - Usage requestId/attemptId 持久化幂等；
  - model_routed 事件与 `/api/model-routes`。
- 未完成：
  - Codex CLI 真实进程 E2E（参数/cwd/stdout/stderr/退出码/超时/取消/清理）；
  - 生产级 Provider Fallback（错误分类、最大次数、循环保护、预算复检、失败 Usage）；
  - 外部 DeepSeek/GPT/Codex/Qwen API 验证。
- 证据：`docs/P3_14_06_C1_FINAL.md`、`docs/evidence/c1-final-*.txt`、`docs/evidence/c1-2b-*.txt`。
- 下一步：用临时 OS 可执行程序验证 Codex 进程；在 AgentRuntime 执行层实现 fallback 状态机。

## 2. R26 稳定性专项

状态：**PARTIAL / FROZEN**

- 分支：`p3-14-04-c-r26-3d-d1-r6`
- HEAD：`9e49940`
- 问题：
  - 默认并行 `orchestration-service` create 偶发 >1.5s；
  - CPU Profile top 为 `spawnSync`（36,512 samples），集中在测试 setup/Orchestrator worktree/planner git；
  - Event Loop 单次 725ms 长延迟；
  - Worker/JobKeeper/ConPTY 进程树未完整采集。
- 已通过：
  - per-run AuditContext 独立生命周期；
  - concurrency 2/4/8/1 全通过；
  - 串行 175/175（当时基线）。
- 证据：`docs/P3_14_04_C_R26_3D_D1_R6_ROOT_CAUSE.md`、`docs/evidence/d1-r6-*`。
- 下一步：进程树 + 最小测试组合二分；将同步 git 改为异步/隔离。

## 3. P3-14-04 Worker

状态：**PARTIAL**

- WorkerSupervisor PoC 有真实 PID/Job，但 TaskExecutor/Provider 未接入生产执行。
- 缺 Worker PID/Job Dashboard 展示。
- 下一步：接入 AgentRuntime workerMode，补三模型 Worker 并行与 Job 验证。

## 4. P3-14-05 Soak / V1.0

状态：**NOT_RUN**

- 2h soak、崩溃恢复、最终 V1.0 验收未开始。
- 依赖 C1 与 R26 闭环。
- 不进入 P3-14-05。

## 5. Dashboard / 成本历史

状态：**PARTIAL**

- 已新增 `/api/costs/history`、`/api/cost-prices/history` 与 Dashboard 面板；
- 待完成实际浏览器截图/交互验收。
- 不得把 unknown 显示为 0。

## 6. 开发纪律

- 不合并 main。
- 不修改 R26 冻结分支。
- 不降低测试阈值/默认并发。
- 每个未闭环项必须更新本文件。
V1-WORKER-STAGE2: PARTIAL. API, controls, logs and dashboard implemented. Live lifecycle E2E, restart control reattachment, browser verification, CPU/RSS/Job telemetry remain open. Full serial suite hang at test 166.
V1-WORKER-STAGE3: PARTIAL. Real API evidence shows POST creates an orchestration but current temporary project blocks before WorkerSupervisor creation. Need valid production-path fixture, then lifecycle and browser E2E. Do not claim REAL_PASS.
Mega batch: Worker creation blockers were identified and fixed (Git fixture and missing scripted payload). Real HTTP single Worker success/restart query now pass in evidence, but pause/resume/cancel/timeout/abnormal API lifecycle and browser acceptance remain NOT_RUN. Codex CLI real E2E and production fallback remain PARTIAL.
Batch 01: PARTIAL. Worker mode/payload blockers fixed. Real HTTP success and restart history query pass. Remaining: full Worker lifecycle, Edge evidence, authenticated Codex CLI, production fallback Usage integration. R26/multi-Worker/Soak deferred.
Batch 02: PARTIAL. Local process harness passes for cwd/args/stdout/stderr/exit/abort. Authenticated Codex CLI NOT_RUN. Worker pause/resume/timeout/abnormal API and Edge evidence NOT_RUN. Fallback integration remains controlled-provider only.
Batch 03: PARTIAL. Scripted delay hook added but HTTP probe still exits before control window. Need dedicated long-running Worker fixture for pause/resume/cancel/timeout/abnormal API and Edge evidence. Fallback Usage/Cost full integration and authenticated Codex remain open.
Batch 04: PARTIAL. Controlled real Worker fixture now proves lifecycle states and abnormal cleanup. Need expose equivalent controlled fixture through HTTP for API evidence. Edge browser and per-attempt Fallback Usage/Cost remain NOT_RUN.
Batch 05: PARTIAL. Protected HTTP fixture now gives real lifecycle control evidence. Need timeout/abnormal/PID disappearance HTTP cases, Edge screenshots, and provider-attempt Usage/Cost persistence. Fixture requires MDC_ALLOW_WORKER_FIXTURE=1 and is disabled by default.
Batch 06: PARTIAL. HTTP timeout and crash fixture evidence passes, including abnormal_exit. Full Provider-backed Usage/Cost/Budget and per-attempt Fallback accounting are NOT_RUN/PARTIAL. Edge browser and authenticated Codex remain open.
Batch 07: PARTIAL. Provider/Budget tests pass and Codex health is authenticated. Do not claim Codex execution. Need deterministic local HTTP Provider through Worker, per-attempt Usage/Cost persistence, and Edge browser evidence.
Batch 08: PARTIAL. Local Provider and protocol evidence passes. Need deterministic local HTTP Provider inside Worker path for real Usage/Cost, Fallback attempt persistence and Edge browser screenshots. Authenticated Codex health is known, execution remains NOT_RUN due billing risk.
Batch 09: PARTIAL. Real Worker Provider E2E now passes for DeepSeek-compatible local HTTP service with Usage and BudgetManager persistence/idempotency. Need GPT/Qwen Worker E2E, full Orchestrator Fallback per-attempt Cost, Dashboard readback and Edge evidence.
Batch 10: PARTIAL. OpenAI and Qwen Worker->Adapter->Usage E2E evidence added. Need API/Dashboard cost readback, live multi-attempt Fallback persistence and Edge browser evidence.
Batch 11: PARTIAL. Usage/Cost API restart readback passes for four Worker identities and unknown cost. Probe seeds BudgetManager rather than capturing automatic Worker persistence. Need live automatic readback, Fallback per-attempt Cost, Edge browser and Codex execution.
Batch 12: PARTIAL. Exact blocker is HTTP fixture bypassing production BudgetManager/API automatic persistence. Need a deterministic local multi-provider Orchestrator fixture and Edge evidence. Do not claim automatic cost loop or Fallback ledger.
Batch 13: PARTIAL. Automatic production Usage chain now passes for DeepSeek through HTTP orchestration, including tokens, identities and restart API readback. Need OpenAI/Qwen automatic paths, real Fallback attempt ledger and Edge evidence.
Batch 14: PARTIAL. Automatic OpenAI/Qwen Worker Usage paths pass with restart readback. Known-cost report source mismatch remains. Need production Fallback ledger and Edge evidence.
Batch 15: PARTIAL. Known-cost automatic Worker path now passes with shared CostPolicy/BudgetManager calculation. Remaining final integrated stage: Fallback ledger, Edge, R26, multi-Worker, Soak, recovery, packaging and approval.
Batch 16 final boundary: targeted regression passes, but V1.0 is NOT APPROVED. Remaining final integrated work is Fallback ledger, Edge, R26, multi-Worker, Soak, packaging and full regression.
Batch 17 final boundary: V1.0 NOT APPROVED. Seven concrete remaining tasks remain: production Fallback ledger, Edge, R26, multi-Worker, Soak/recovery, release package, final full regression. Default parallel HANG evidence retained.
Batch 18: PARTIAL. Production attempt instrumentation and bounded API now exist with provider/model/worker/run/task/request/attempt/status/error/timestamps. Need deterministic local multi-provider Orchestrator E2E to validate ledger semantics, then Edge/R26/multi-Worker/Soak/release.
Batch 19: PARTIAL. Production fallback now checks target budget immediately before takeover and persists model_takeover_blocked. Need six-scenario local HTTP Orchestrator E2E and remaining final acceptance work.
BATCH-19 supplement: four-model fallback selection production path updated with configurable fallbackOrder and attempted-provider exclusion. Need real multi-provider Orchestrator E2E to verify all scenarios.
Batch 20: PARTIAL. Codex Worker protocol boundary fixed in production code and 9/9 targeted tests pass. Need real four-model Orchestrator fallback scenarios and final acceptance work.
Batch 21: PARTIAL. First real Orchestrator fallback path now observed with local HTTP DeepSeek 500 -> Qwen success, distinct Worker/Run/request/attempt IDs and Usage. Need complete acceptance matrix and fix/prepare integration fixture.
Batch 22: PARTIAL. Planner default acceptance production fix committed. Real fallback provider order remains observed, but integration-task acceptance still blocks final run completion and needs a dedicated executable integration fixture.
BATCH-22 Integrator blocker resolved. Root cause was integrate() reading only plan.scan.testCommand and ignoring integration PlannedTask acceptance. Real fallback E2E now completes through Integrator.

## Batch Final (2026-11-22)

- Worker API/Registry/Dashboard: PARTIAL→REAL_PASS for single Worker (Edge real process fixture, pause/resume/cancel, restart query); multi-Worker remains open.
- Dashboard cost/monthly/usage/price/routing + Worker panel Edge screenshots: REAL_PASS (button click automation still NOT_RUN).
- Default parallel: 201/201 PASS once; serial 201/201 PASS.
- Remaining Codex: R26/create timeout/spawnSync, 2h soak, multi-Worker, Codex authenticated CLI execution, external APIs, final release.

## BATCH-23 update

- Multi-Worker real HTTP isolation: TEST_PASS (4 OS workers, restart history).
- R26 default parallel: 1/3 pass; create timeout 2132/2338ms still reproducible; no production fix.
- Remaining Codex: R26 root cause, 2h soak, release package, external APIs, Dashboard click automation.

## BATCH-25 update

- Production Orchestrator multi-worker: TEST_PASS (2 concurrent runs, 2 OS workers, distinct PID/task/workspace).
- Root cause of earlier "0 workers": test filtered WorkerRegistry.runId instead of orchestrationId; production records were present.
- R26 default parallel: serial 203/203; default 202/203 with create 2161ms fail. R26 still open for Codex.

## BATCH-26 update

- Production `/api/workers` concurrency now configurable (default 2, max 4).
- Same-orchestration multi-worker TEST_PASS: one run, two tasks, two OS workers, overlapping intervals, distinct PID/workspace.
- Serial 204/204; default parallel 204/204 once. R26 create timeout still not fixed.

## BATCH-27 update

- Re-ran production Fallback DeepSeek 500 -> Qwen Worker success; Run completed; 4 fallback_attempts; Qwen usage 21/9/30.
- Default parallel round 2 hung at R10 Cancel after 240s; 5-round acceptance incomplete; R26 remains blocked.
- No Soak/release.

## BATCH-27-R2 update

- Hardened WorkerSupervisor.terminate: kill host/worker even after exit, bounded taskkill, destroy stdio.
- Serial 204/204. Default parallel still hangs in worker-supervisor/r11 under load; 5-round acceptance incomplete.
- R26 remains BLOCKED for Codex.

## BATCH-28 update

- Production terminate fix committed: no early return after exited, force taskkill/SIGKILL worker+host, destroy stdio.
- Removed SuspendedLauncher leaks in targeted tests; serial 204/204.
- Default 5 rounds: 4 completed with failures (create timeout, git under load, integrator race), round 5 hung at jobkeeper. R26 still blocked.

## BATCH-29 update

- JobKeeper.close now waits for child exit, kills on timeout, destroys stdio.
- Default parallel 5 rounds completed with no hang; create still fails all 5 at 2.2s. R26 not closed.

## BATCH-30 update

- Instrumented create route: readBody 0-1ms, clients 0-1ms, service 2-3ms, response 2-3ms; client observed 752ms under 6 CPU burners and 2.2s under default parallel.
- Root cause: test-process CPU starvation/OS child concurrency, not production create. Test resource isolation not yet implemented. R26 remains blocked.

## BATCH-30 FINAL update

- Root cause proven: create route 2-3ms; 2.2s client delay is test-process CPU starvation from concurrent OS-heavy tests.
- Added tests/os-heavy-guard.ts locking 16 OS-heavy test files; Node test concurrency unchanged.
- Default parallel 5/5 rounds 204/204 PASS; serial 204/204; no launcher/jobkeeper leftovers. R26 closed.
- Remaining: 2h Soak, release package, four-model matrix, dashboard click automation.

## BATCH-31 update

- Release candidate v1.0.0-rc1 built and smoke-tested from independent extract; SHA256 recorded.
- 2h Soak NOT_RUN (no fake shortened run); four-model matrix partial; dashboard browser clicks not run. V1.0 NOT APPROVED.
