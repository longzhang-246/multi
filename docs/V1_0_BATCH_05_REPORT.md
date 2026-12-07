# V1.0 Batch 05 report

Status: PARTIAL

## Completed

- Added an explicitly protected HTTP Worker fixture path, enabled only by `MDC_ALLOW_WORKER_FIXTURE=1`.
- The fixture uses the existing `WorkerSupervisor`, real SuspendedLauncher OS processes and the existing WorkerRegistry.
- Real HTTP evidence now covers creation, running, pause, resume, cancel, result query, history query after restart and 409 control rejection after restart.
- Worker result records preserve PID, host PID, workerId, runId, taskId, projectId, provider/model, requestId and attemptId.
- Worker lifecycle and fallback/cost targeted tests pass.

## Evidence

- HTTP fixture: `docs/evidence/v1-batch05-http-fixture.json` and `.txt`.
- Targeted tests: 18/18 PASS, `docs/evidence/v1-batch05-targeted.txt`.
- Build: TEST_PASS.

## Remaining

- HTTP timeout, abnormal exit and PID disappearance scenarios are NOT_RUN in this fixture probe.
- Usage token/cost/budget fields for the synthetic fixture are not provider usage and are NOT_RUN.
- Full production Fallback per-attempt Usage/Cost persistence remains PARTIAL. Existing controlled Scheduler/Handoff tests pass.
- Edge browser interaction, screenshots, API failure and empty-state evidence are NOT_RUN.
- Authenticated Codex CLI is NOT_RUN. Local process protocol tests remain available.
- Full serial/default parallel tests retain prior HANG evidence and were not repeated.
- R26, multi-Worker, Soak and final release remain deferred.

Quota consumption: UNKNOWN.

The fixture route is test-only and requires an explicit environment flag. It is not enabled by default.
