# V1.0 Batch 09 report

Status: PARTIAL

## Completed

- Added a repeatable real Worker Provider E2E script.
- It starts a local deterministic HTTP server, launches a real Windows Worker through `WorkerSupervisor`, runs `worker-main` and `TaskExecutor`, calls the DeepSeek-compatible Adapter, receives a JSON file edit and real token usage, and verifies the file and test result.
- The evidence contains Worker ID, PID, Host PID, task result, input/output tokens and `task.usage` IPC.
- The script records the captured usage with BudgetManager, verifies duplicate request/attempt idempotency and reloads StateStore history.
- Build passed.

## Evidence

- Worker Provider E2E JSON: `docs/evidence/v1-batch09-worker-provider.json`.
- Raw Worker Provider output: `docs/evidence/v1-batch09-worker-provider.txt`.

## Not run or incomplete

- The E2E uses a local DeepSeek-compatible HTTP server. GPT/OpenAI and Qwen through real Worker processes were not run in this batch.
- BudgetManager persistence is verified from captured Worker usage, but a full HTTP API/Dashboard readback was not run.
- Production Fallback with independent per-attempt Usage/Cost through a live Orchestrator remains PARTIAL. Existing controlled Scheduler/Handoff tests remain the evidence.
- Edge browser screenshots, DOM/API comparison and interaction are NOT_RUN.
- Authenticated Codex model execution is NOT_RUN to avoid unbounded chargeable usage. Protocol and health evidence remain valid.
- Full serial/default parallel suites retain prior HANG evidence and were not repeated.
- R26, multi-Worker, Soak and final release remain deferred.

Quota consumption: UNKNOWN.
