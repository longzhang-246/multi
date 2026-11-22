# V1.0 Batch 11 report

Status: PARTIAL

## Completed

- Added a real HTTP API readback and restart probe for Worker Usage and Cost data.
- Seeded usage through BudgetManager with DeepSeek, OpenAI, Qwen and unknown-price Codex records, including workerId, runId, taskId, orchestrationId, requestId and attemptId.
- Verified `/api/usage` and `/api/costs` before and after service restart.
- Verified four Worker IDs remain present after restart and unknown Codex cost is reported as unknown rather than zero.
- Reused the already passing real Worker Provider E2E for DeepSeek, OpenAI and Qwen.

## Evidence

- API/Cost restart readback: `docs/evidence/v1-batch11-usage-api.json` and `.txt`.
- DeepSeek Worker Provider: `docs/evidence/v1-batch09-worker-provider.json`.
- OpenAI/Qwen Worker Provider: `docs/evidence/v1-batch10-gpt-qwen-e2e.json`.
- Build: TEST_PASS.

## Not run or incomplete

- The API readback probe seeds BudgetManager records and is not a new Worker execution. Full live HTTP Worker-to-API automatic persistence remains PARTIAL.
- Production Fallback with per-attempt Usage/Cost through a live Orchestrator remains PARTIAL. Existing controlled Scheduler/Handoff coverage remains valid.
- Edge browser screenshots, DOM/API comparison and interaction are NOT_RUN.
- Authenticated Codex model execution remains NOT_RUN due chargeable execution risk.
- Full serial/default parallel suites retain prior HANG evidence and were not repeated.
- R26, multi-Worker, Soak and final release remain deferred.

Quota consumption: UNKNOWN.
