# V1.0 Batch 02 report

Status: PARTIAL

## Completed

- Reused the production Worker API and orchestration path. A real Windows Worker completed through HTTP and persisted Worker PID, host PID, result, requestId and attemptId.
- Revalidated historical query after service restart and the explicit 409 boundary when the old Supervisor is not reattached.
- Added a real OS process protocol harness covering cwd, arguments, stdout, stderr, exit code, supervised execution and Abort cancellation. This is a local protocol test, not authenticated Codex CLI acceptance.
- Added providerLocked protection and attempted-provider cycle protection in AgentHandoffCoordinator.
- Existing scheduler handoff integration, failure classification, model registry and cost routing tests pass.

## Not completed or not verifiable

- Pause/resume API was not captured in the real HTTP evidence because the scripted task completed before the polling control window. Marked NOT_RUN rather than PASS.
- Timeout, abnormal exit, PID disappearance and full Usage/Cost/Budget lifecycle remain NOT_RUN.
- Edge browser interactions, screenshots, API failure and empty-state evidence remain NOT_RUN.
- Authenticated Codex CLI remains NOT_RUN. The local process harness must not be treated as Codex authentication.
- Full production Fallback with independent live Usage for every failed attempt remains PARTIAL. The existing Orchestrator/Scheduler handoff path is covered by controlled-provider tests.
- R26/C-01, multi-Worker, Soak and release acceptance remain deferred.

## Tests

- `npm run build`: TEST_PASS.
- Targeted Worker, process harness and handoff tests: 6/6 PASS, `docs/evidence/v1-batch02-targeted.txt`.
- Real Worker API probe: success and restart query observed, full lifecycle PARTIAL, `docs/evidence/v1-batch02-worker-api.txt` and `docs/evidence/v1-worker-stage3-api-e2e.json`.
- Serial/default parallel full suite: existing HANG evidence retained, not rerun repeatedly.
- Quota consumption: UNKNOWN.

Next batch should provide a deliberately long-running production-path Worker fixture for pause/resume/cancel and complete browser acceptance, then finish Fallback Usage persistence and authenticated Codex CLI if credentials are available.
