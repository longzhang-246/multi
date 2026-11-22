# V1.0 Batch 13 report

Status: PARTIAL

## Completed

- Fixed the production Worker environment seam by forwarding `DEEPSEEK_BASE_URL` and `DEEPSEEK_MODEL` into isolated Worker processes.
- Extended `POST /api/workers` to select an explicitly allowed provider for controlled local execution.
- Ran a real HTTP production-path E2E through:

  `POST /api/workers → OrchestrationService → AutonomousOrchestrator → AgentRuntime → WorkerSupervisor → worker-main → TaskExecutor → DeepSeek Adapter → local HTTP Provider → task.usage IPC → BudgetManager → StateStore → /api/usage and /api/costs`.

- Verified real returned input/output/total tokens, Worker ID, Run ID, Task ID, orchestration ID, requestId and attemptId.
- Verified automatic API Usage readback and service restart persistence.
- Build passed.

## Evidence

- Automatic production Usage E2E: `docs/evidence/v1-batch13-auto-usage.json` and `.txt`.

## Not run or incomplete

- Automatic HTTP production-path E2E for OpenAI and Qwen: NOT_RUN in this batch.
- Known price/cost assertion for the local `deepseek-local` model: the record is correctly unknown because no price is configured.
- Production multi-attempt Fallback with per-attempt Usage/Cost: NOT_RUN.
- Edge browser screenshots, DOM/API comparison and interaction: NOT_RUN.
- Authenticated Codex model execution: NOT_RUN.
- Full serial/default parallel suites: prior HANG evidence retained and not repeated.
- R26, multi-Worker, Soak and final release remain deferred.

Quota consumption: UNKNOWN.
