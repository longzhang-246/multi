# V1.0 Batch 06 report

Status: PARTIAL

## Completed

- Added HTTP fixture timeout and crash modes behind `MDC_ALLOW_WORKER_FIXTURE=1`.
- Real HTTP timeout evidence records a running Worker, timeout error and cancelled terminal state.
- Real HTTP crash evidence records a running Worker, non-zero process exit and persisted `abnormal_exit`, PID, host PID and error.
- Logs and result endpoints were queried for both exception cases.
- Existing real lifecycle fixture, Scheduler/Handoff fallback and cost routing tests remain passing.
- No R26, Store, AuditContext, Lease, ProjectLog or default concurrency core was changed.

## Evidence

- HTTP exception evidence: `docs/evidence/v1-batch06-http-exceptions.json` and `.txt`.
- Targeted Worker/Fallback/Cost tests: 17/17 PASS, `docs/evidence/v1-batch06-targeted.txt`.
- Build: TEST_PASS.

## Not run or incomplete

- Full production Worker Usage/Cost/Budget with real token-bearing Provider: NOT_RUN. Fixture usage is synthetic and does not claim token/cost values.
- Per-attempt production Fallback Usage/Cost persistence: PARTIAL. Controlled Orchestrator/Scheduler tests pass, complete accounting remains open.
- Edge browser screenshots and real button/API failure/empty-state verification: NOT_RUN.
- Authenticated Codex CLI: NOT_RUN. Local OS protocol test remains the available evidence.
- Full serial/default parallel suite: prior HANG evidence retained, not repeated.
- Multi-Worker, Soak, R26 and final release remain deferred.

Quota consumption: UNKNOWN.
