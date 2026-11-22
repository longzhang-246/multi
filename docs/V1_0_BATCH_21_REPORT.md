# V1.0 Batch 21 report

Status: PARTIAL

## Real production E2E completed

- Started a local deterministic HTTP Provider.
- Started the real HTTP Console server and created a Worker through `POST /api/workers`.
- DeepSeek request failed with a real HTTP 500 response.
- Production Orchestrator/Scheduler/Handoff selected Qwen.
- A second real Windows Worker executed Qwen through the Qwen Adapter and succeeded.
- `/api/fallback-attempts` returned both attempts with distinct Worker IDs, Run IDs, requestIds, attemptIds, providers, models and timestamps.
- `/api/usage` returned Qwen token Usage from the successful attempt.
- The overall orchestration later failed at integration because the temporary fixture had no executable acceptance command. The model fallback itself was observed through the production path and is not being overstated as a completed orchestration.

Evidence:

- `docs/evidence/v1-batch21-fallback-e2e.json`
- `docs/evidence/v1-batch21-fallback-e2e.txt`

## Tests

- `npm run build`: TEST_PASS.
- Real DeepSeek-fail → Qwen-success Provider calls: observed.
- Fallback attempt API and Usage API: observed.
- Full six-scenario matrix: NOT_RUN.
- Edge, R26, multi-Worker, Soak and release: NOT_RUN.

V1.0 remains NOT APPROVED. Quota consumption: UNKNOWN.
