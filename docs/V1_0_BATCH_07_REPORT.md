# V1.0 Batch 07 report

Status: PARTIAL

## Completed

- Reused the protected HTTP Worker fixture and existing Registry/Supervisor path.
- Revalidated Worker provider/cost-related local tests and BudgetManager tests.
- Revalidated GPT supervisor, Qwen adapter, Cost Routing and Handoff integration.
- Confirmed the installed Codex CLI version and authenticated health state without starting a chargeable model execution.

## Evidence

- Provider, Usage, Budget and Fallback targeted tests: 23/23 PASS, `docs/evidence/v1-batch07-provider-cost-targeted.txt`.
- Codex CLI health: `docs/evidence/v1-batch07-codex-health.txt`.
- Codex CLI help/protocol surface: `docs/evidence/v1-batch07-codex-help.txt`.
- HTTP Worker timeout/crash and abnormal-exit evidence remains in `docs/evidence/v1-batch06-http-exceptions.json`.
- Build: TEST_PASS.

## Not run or incomplete

- Full Worker-to-real-Provider token/cost/budget HTTP E2E: NOT_RUN. Existing HTTP fixture is synthetic and must not fabricate tokens or cost.
- Fallback per-attempt Usage/Cost through a live multi-provider Orchestrator run: PARTIAL. Controlled Scheduler/Handoff tests pass, but complete accounting evidence is open.
- Authenticated Codex model execution: NOT_RUN. Health is authenticated, but no chargeable execution was started in this batch.
- Edge browser screenshots, controls, API failure, empty state and restart UI: NOT_RUN.
- Full serial/default parallel suite: prior HANG evidence retained and not repeated.
- R26, multi-Worker, Soak and final release remain deferred.

Quota consumption: UNKNOWN.

The next batch should use a local HTTP provider with deterministic token responses inside the Worker path, then verify per-attempt Usage/Cost persistence and perform Edge browser acceptance. Codex execution requires explicit cost approval or a non-chargeable authenticated test mode.
