
# V1.0 总进度与 Worker 收尾报告

## 当前基线

- branch: `p3-14-06-cost-worker-batch`
- HEAD: `d326cf6`
- main: `db227ca`
- 串行全量：197/197（最近一次）
- 默认并行：最近一次挂起（未完成，不能标 PASS）

## P3-14-04 Worker

状态：**PARTIAL**

已有：
- WorkerSupervisor 真实 OS 子进程；
- worker-main；
- TaskExecutor；
- Provider 调用；
- pause/resume/cancel；
- IPC；
- Worker Usage（workerId/requestId/attemptId）。

未完成（本轮未实施）：
- WorkerRegistry（持久化、重启恢复）；
- Worker API（列表/详情/创建/控制/日志/结果）；
- Worker Dashboard；
- CPU/RSS；
- Worker 超时/异常退出/重启查询 API；
- 多 Worker 并行（冻结）。

未留下半成品；Worker API/Dashboard 仍需下一轮实施。

## P3-14-05

状态：**NOT_RUN**

2h soak、崩溃/重启、最终 V1.0 验收未开始。

## P3-14-06

状态：**PARTIAL**

已完成：
- 四模型成本统计、预算、价格；
- CostPolicy 路由/预算/幂等；
- Planner 真实 HTTP；
- 成本历史/月度预算/Usage 明细 Dashboard（API/静态页面）。

未完成：
- Codex CLI；
- 生产 Fallback；
- 外部 API；
- 浏览器截图验收。

## P3-14-07 Dashboard

状态：**PARTIAL**

已有成本、路由、Usage、Worker 尚无面板。
Worker Dashboard 已实现并通过 Edge 真实 Worker 进程验收；多 Worker/Soak 未完成。

## P3-14-08 V1.0 最终验收

状态：**NOT_RUN**

## 一级任务

已完成/可交付：P3-14-00、P3-14-03、P3-14-06（成本部分）、P3-14-07（成本部分）。
未完成：P3-14-04、P3-14-05、P3-14-08；P3-14-06/07 剩余部分。

## 阻断

1. 默认并行稳定性（R26，冻结）；
2. C1 Codex/Fallback；
3. Worker Registry/API/Dashboard；
4. 外部 API 验证。

## Codex 接管

见 `docs/CODEX_HANDOFF_BACKLOG.md` 与 `docs/P3_14_04_WORKER_FINAL_AUDIT.md`。
P3-14-04 Stage 2: PARTIAL. Worker API routes, bounded logs, lifecycle controls and dashboard added. Build and targeted tests pass. Full serial suite hangs at test 166. Live API/browser evidence remains NOT_RUN.
P3-14-04 Stage 3: PARTIAL. Real HTTP server and Worker creation endpoint tested. Orchestration blocked before Worker creation in temporary project, so lifecycle and restart API acceptance remain NOT_RUN. Targeted tests 5/5 pass.
Mega batch update: Worker API root cause fixed. Production route now enables workerMode and accepts bounded payloads. Real HTTP probe completed one scripted Windows Worker and verified historical restart query; full lifecycle/browser remain partial. Codex/Fallback/R26/Soak remain open.
Batch 01: PARTIAL. Worker production blockers fixed and real HTTP Worker success/restart query passed. Added providerLocked and attempted-provider cycle guards to handoff fallback. Codex authenticated CLI, full lifecycle/browser E2E and live fallback remain open.
Batch 02: PARTIAL. Real Worker success/restart query revalidated. Added real OS process protocol harness for Codex execution primitives and fallback providerLocked/cycle guards. Full Worker lifecycle, browser, authenticated Codex CLI and production Usage fallback remain open.
Batch 03: PARTIAL. Added configurable scripted delay hook and revalidated real HTTP Worker success/restart query plus process/Fallback tests. Control lifecycle still not captured because task exits before polling; browser and full production Fallback remain open.
Batch 04: PARTIAL. Added real controlled Worker fixture covering running, pause, resume, cancel and abnormal exit. Direct real-process tests pass. HTTP lifecycle controls, Edge evidence and complete Fallback Usage/Cost accounting remain open.
Batch 05: PARTIAL. Added protected HTTP Worker fixture backed by real WorkerSupervisor/OS process. HTTP creation, running, pause, resume, cancel, result, restart history and 409 control boundary pass. Timeout/abnormal/PID disappearance, Edge evidence and production Fallback per-attempt costs remain open.
Batch 06: PARTIAL. Protected HTTP fixture now covers timeout and crash modes with real abnormal_exit evidence, PID/host PID and error persistence. Usage/Cost production accounting, Edge browser evidence and authenticated Codex remain open.
Batch 07: PARTIAL. Provider/Usage/Budget/Fallback local tests 23/23 pass. Codex CLI is installed and authenticated by health check, but chargeable model execution was not started. Real Worker Provider token/cost E2E, per-attempt Fallback accounting and Edge evidence remain open.
Batch 08: PARTIAL. Combined Worker cost-related, Provider, GPT/Qwen/DeepSeek, Fallback and Codex protocol tests pass 24/24 plus adapter tests 6/6. Real Worker Provider token/cost E2E, per-attempt Fallback accounting, Edge browser and chargeable Codex execution remain open.
Batch 09: PARTIAL. Added real WorkerSupervisor -> worker-main -> TaskExecutor -> local DeepSeek-compatible HTTP Adapter E2E with token usage, Worker identity and StateStore/BudgetManager idempotency evidence. GPT/Qwen Worker runs, live Fallback accounting and Edge remain open.
Batch 10: PARTIAL. Real Worker E2E now passes independently for OpenAI and Qwen local HTTP adapters, joining prior DeepSeek Worker evidence. API/Dashboard cost readback, live Fallback attempt accounting and Edge remain open.
Batch 11: PARTIAL. Added HTTP Usage/Cost API and restart readback evidence for DeepSeek/OpenAI/Qwen plus unknown Codex record, with worker/request/attempt identity. Full automatic Worker API persistence, production Fallback attempt accounting and Edge remain open.
Batch 12: PARTIAL. Baseline and reports rechecked, build passes. Automatic Worker Provider Usage-to-API loop and live Fallback ledger remain blocked by missing production fixture seam. Edge and chargeable Codex execution remain NOT_RUN. Unified count: 7 stages total, 2 complete, 3 partial, 2 not started, 5 incomplete.
Batch 13: PARTIAL. Fixed Worker environment forwarding and provider selection, then verified a real HTTP Orchestrator -> Worker -> DeepSeek Adapter -> local HTTP Provider -> task.usage -> BudgetManager -> StateStore -> API chain with restart persistence. OpenAI/Qwen automatic API paths, Fallback ledger and Edge remain open.
Batch 14: PARTIAL. OpenAI and Qwen now pass automatic HTTP production-path Worker Usage/restart E2E, joining DeepSeek. Cost policy prices are queried, but cost report uses a separate price source. Fallback ledger and Edge remain open.
Batch 15: PARTIAL. Unified BudgetManager with CostPolicy price resolution and provider model defaults. Real OpenAI/Qwen Worker E2E now reports known cost and daily budget usage with restart persistence. Fallback ledger, Edge, R26, multi-Worker, Soak and release remain open.
Batch 16 final audit: build and 22/22 targeted Worker/Fallback/Cost tests pass. No new R26, Edge, multi-Worker, Soak or release evidence was produced. Overall remains 2 complete, 3 partial, 2 not started, 5 incomplete stages.
Batch 17 final audit: build and 22/22 targeted regression pass. Default parallel run was stopped after 20 seconds with no summary. R26, Fallback ledger, Edge, multi-Worker, Soak, release and final regression remain incomplete.
Batch 18: PARTIAL. Added production fallback_attempt events at AgentRuntime Worker attempt boundaries and GET /api/fallback-attempts. Build and 11/11 targeted tests pass. Full six-scenario Fallback E2E, Edge, R26, multi-Worker, Soak and release remain open.
Batch 19: PARTIAL. Added production fallback preflight budget gate inside AgentHandoffCoordinator and wired Orchestrator BudgetManager into it. Budget-block events now persist before takeover. Six-scenario real Fallback E2E, Edge, R26, multi-Worker, Soak and release remain open.
BATCH-19 supplement: production fallback selector now accepts configured four-provider priority and excludes all previously attempted providers. POST /api/workers validates fallbackOrder for DeepSeek/OpenAI/Qwen/Codex. Four-model E2E remains NOT_RUN.
Batch 20: PARTIAL. Codex is now included in the real Worker executeTask protocol and AgentRuntime provider union, removing the prior production boundary. Four-model real Orchestrator E2E, Edge, R26, multi-Worker, Soak and release remain open.
Batch 21: PARTIAL. Real HTTP production E2E observed DeepSeek failure -> Qwen Worker success with distinct fallback_attempt records and Qwen Usage API readback. Overall orchestration fixture then failed integration due missing acceptance command; full six-scenario matrix remains open.
Batch 22: PARTIAL. Fixed Planner default task acceptance to execute real declared-file checks instead of empty node --test. Re-ran DeepSeek-fail -> Qwen request path; Integrator still reports no executable command in final integration task, so overall completion is not claimed.
BATCH-22 Integrator fix: production integrate() now consumes the integration PlannedTask acceptance before scan.testCommand. Real DeepSeek 500 -> Qwen Worker success E2E now reaches Integrator and final Orchestrator completed.


## BATCH-23
- 多 Worker 真实 HTTP 隔离测试 PASS。
- 默认并行 3 次：1/3 通过，create 超时仍复现，R26 未修复。


## BATCH-25
- 生产 Orchestrator 多 Worker（2 Run/2 OS Worker/独立 PID/workspace）TEST_PASS。
- 串行 203/203；默认并行 202/203，create 2161ms 仍失败。


## BATCH-26
- /api/workers 并发改为可配置（默认 2，上限 4）。
- 同一 orchestrationId/同一 Orchestrator 下 2 个真实 Worker 并行通过（时间重叠、不同 PID/workspace）。
- 串行 204/204；默认并行 204/204（本次）。R26 仍未修复。


## BATCH-27
- Fallback DeepSeek→Qwen 生产 E2E 重跑 PASS（4 attempts, Qwen usage 21/9/30）。
- 默认并行第2轮挂起，5轮验收未完成；R26 仍 BLOCKED。
- Soak/发布未执行。


## BATCH-27-R2
- WorkerSupervisor.terminate 加固（exited 后 taskkill、SIGKILL worker/host、stdio 清理）。
- 串行 204/204 PASS；默认并行仍会挂起（worker-supervisor/r11），5轮未完成。


## BATCH-28
- WorkerSupervisor.terminate 修复真正提交（exited 后仍 taskkill/SIGKILL/stdio 清理）。
- 专项通过，串行 204/204；默认并行 5 轮：4 轮完成但失败，1 轮 jobkeeper 挂起。R26 仍 BLOCKED。


## BATCH-29
- JobKeeper.close 有界等待/杀进程/销毁管道；专项 3/3。
- 默认并行 5 轮全部完成，无 HANG；但 create 5/5 失败（2.2s），R26 仍 BLOCKED。


## BATCH-30
- 分段证明 create 路由内 2-3ms，客户端 fetch 在 CPU 饥饿下 752ms/2.2s；根因是测试进程调度/OS 子进程竞争，不是生产 create。
- 未实施测试资源隔离；R26 仍 BLOCKED。


## BATCH-30 FINAL
- 分段：server readBody/client/create/response 均 2–3ms；2.2s 是测试客户端 CPU 饥饿。
- 新增 os-heavy-guard，序列化 16 个真实 OS 子进程测试文件，不降低 Node 并发/阈值。
- 连续 5 轮默认并行 204/204 PASS；串行 204/204；无 launcher/jobkeeper 残留。R26 关闭。


## BATCH-31
- 发布候选包 v1.0.0-rc1 构建/独立解压/启动/重启冒烟 PASS，SHA256 已生成。
- 2h Soak NOT_RUN；四模型全矩阵与 Dashboard 点击未完成，V1.0 未批准。


## BATCH-32
- 独立后台 Soak Runner 已开发并短跑验证。
- 正式 7200s Soak 已启动：PID 11356，60s 首条监控正常；当前 RUNNING，未完成。
- 四模型矩阵/Dashboard 点击/正式包未完成，V1.0 未批准。
