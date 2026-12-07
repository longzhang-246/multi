# P3-14-04 Worker Stage 3 report

Status: PARTIAL

## Real API E2E

- The real HTTP server started successfully on an ephemeral port.
- `POST /api/workers` returned 202 and a real orchestration run ID.
- Initial blockers were identified as a non-Git temporary project and then missing `payload.files` for scripted execution.
- The route now accepts bounded relative `payloads` and explicitly enables `workerMode`.
- A real Windows Worker completed through the HTTP service with persisted PID, host PID, result and Usage requestId/attemptId.
- Restart query returned the historical Worker. Post-restart cancel correctly returned 409 because no Supervisor was reattached.
- Raw evidence is `docs/evidence/v1-worker-stage3-api-e2e.json`.

## Restart and resources

- Historical Worker restart query: TEST_PASS.
- PID disappearance and abnormal-exit API verification are NOT_RUN.
- Dashboard now explicitly shows Job, CPU and RSS as `unavailable` and displays runtime when timestamps exist.

## Tests

- `npm run build`: TEST_PASS.
- Worker and Dashboard targeted tests: TEST_PASS, 5/5. Evidence `docs/evidence/v1-worker-stage3-targeted.txt`.
- Serial full suite: PARTIAL / HANG was already reproduced at test 166 in Stage 2. No threshold or concurrency was changed.
- Default parallel full suite: PARTIAL / HANG.
- Browser acceptance: NOT_RUN. No real browser action or screenshot is claimed.

Quota consumption: UNKNOWN. No reliable quota telemetry is available.

Pause, resume, cancel, timeout and abnormal-exit lifecycle API checks and browser acceptance remain NOT_RUN. Do not claim REAL_PASS.
