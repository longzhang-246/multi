
# P3-14-04 Worker 最终审计

## 已存在

- `AgentRuntime.executeWorkerTask` 启动真实 `WorkerSupervisor`；
- `worker-main.executeTask` 使用真实 `TaskExecutor`；
- `TaskExecutor` 调用现有 Provider 接口；
- host/worker PID、pause/resume/cancel、IPC 日志已有测试；
- Worker 进程使用独立 workspacePath / artifactDir。

## 缺口（PARTIAL）

1. Worker Usage 缺少 workerId、requestId/attemptId 关联；
2. 没有 Worker 注册表/持久化状态，重启后无法查询历史 Worker；
3. 没有 Worker API（列表/详情/启动/暂停/恢复/取消/日志）；
4. 没有 Worker Dashboard；
5. CPU/RSS 未采集（必须显示不可用，不能编造）；
6. 多 Worker 并行仍受 R26/C-01 冻结约束；
7. Codex Provider 不在 worker-main 的 provider 联合类型中，真实 CLI 未验收。

## 现有测试

- worker-supervisor.test.ts
- worker-ipc-auto.test.ts
- worker-project-log.test.ts
- provider 相关测试

## 下一步

1. 先加 Worker 内存/持久化注册表（只读 snapshot，不碰 Store 核心）；
2. AgentRuntime 记录 workerId 到 Usage；
3. 增加 `/api/workers` GET + 控制接口；
4. Dashboard Worker 面板；
5. 再做多 Worker 并行。

## 状态

**PARTIAL / NOT_IMPLEMENTED（API/Dashboard）**

不把现有 PoC 冒充完整 Worker 生产系统。
Stage 2 update: Worker routes and dashboard implemented, with bounded logs and active Supervisor controls. PARTIAL pending live API/browser E2E and restart verification.
Stage 3 update: Real server/API attempt retained. Temporary project blocked before Worker creation, so lifecycle, restart and browser acceptance remain NOT_RUN. Resource fields display unavailable when uncollected.
Mega batch update: Worker API now explicitly enables workerMode and validates bounded payloads. Real HTTP scripted Worker success and restart history query were observed. Full lifecycle and browser acceptance remain open.
Batch 01 update: production Worker path now forwards workerMode and validates payloads. Real HTTP success and restart query pass. Full lifecycle and browser evidence remain open.
Batch 02 update: Real Worker success/restart query revalidated. Full pause/resume/cancel/timeout/abnormal API lifecycle and browser evidence remain open.
Batch 03 update: configurable scripted delay hook added. Real success/restart query remains valid, but control lifecycle timing evidence is still NOT_RUN.
Batch 04 update: real controlled Worker fixture verifies running, pause, resume, cancel and abnormal exit. HTTP orchestration lifecycle and browser acceptance remain open.
Batch 05 update: protected HTTP fixture backed by real WorkerSupervisor verifies running, pause, resume, cancel, result and restart control boundary. Timeout/abnormal/PID disappearance and browser evidence remain open.
Batch 06 update: HTTP fixture timeout and crash modes now persist cancelled/abnormal_exit states and process identifiers. Provider-backed cost and browser acceptance remain open.
Batch 07 update: local Provider/Budget/Fallback tests pass and Codex CLI health is authenticated. Worker synthetic fixture still lacks real token/cost accounting; browser acceptance remains open.
Batch 08 update: Provider/Budget/Fallback and local adapter tests pass. Real Worker Provider token/cost integration and Edge browser acceptance remain open.
Batch 09 update: real Worker -> TaskExecutor -> local DeepSeek-compatible HTTP Adapter path verified with token Usage and BudgetManager StateStore/idempotency evidence. Full four-model and browser acceptance remain open.
Batch 10 update: real Worker OpenAI and Qwen local HTTP Adapter execution passes with token Usage. Dashboard readback and full Fallback accounting remain open.
Batch 11 update: Usage/Cost API and restart readback evidence added for DeepSeek/OpenAI/Qwen/Codex identities. Automatic Worker persistence and browser acceptance remain open.
Batch 12 update: baseline/build verified. Automatic Worker Provider Usage-to-API persistence remains open because current fixture bypasses server BudgetManager; no new production seam added.
Batch 13 update: production HTTP Worker path now forwards DeepSeek local base/model and automatically persists task.usage through BudgetManager/StateStore. Full multi-provider and browser acceptance remain open.
Batch 14 update: OpenAI and Qwen automatic HTTP Worker Usage paths pass. Cost report price-source alignment, Fallback ledger and browser acceptance remain open.
Batch 15 update: BudgetManager now resolves cost from shared CostPolicy prices and AgentRuntime supplies provider model defaults. Known-cost Worker E2E passes for OpenAI/Qwen.
