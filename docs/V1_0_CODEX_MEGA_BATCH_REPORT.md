# V1.0 Codex Mega Batch Report

Status: PARTIAL. V1.0 APPROVED is not requested or supported by the evidence.

## Completed in this batch

- Located the real Worker API blocker. The temporary project needed a Git repository with the configured `main` branch, and scripted execution needed bounded `payloads`.
- Added production `workerMode` propagation from OrchestrationService options into AgentRuntime.
- Added validated relative payload support to `POST /api/workers`.
- Re-ran a real HTTP service probe with a real Windows Worker process. The Worker completed successfully and persisted PID, host PID, result and Usage requestId/attemptId.
- Verified historical Worker query after service restart. Control returned 409 because the old Supervisor was not reattached.
- Kept resource fields explicitly unavailable when not collected.

## Evidence

- Real Worker API probe: `docs/evidence/v1-worker-stage3-api-e2e.json`.
- Codex/model/cost routing targeted tests: 18/18, `docs/evidence/v1-mega-codex-fallback-targeted.txt`.
- Build: TEST_PASS.
- Worker/Dashboard targeted tests from Stage 3: 5/5.
- Serial and default parallel full suite: PARTIAL / HANG. The run was stopped after no final summary. Raw log `docs/evidence/v1-mega-serial-full.txt`.
- Browser E2E and screenshots: NOT_RUN.

## Remaining

- Full pause/resume/cancel/timeout/abnormal-exit HTTP lifecycle and Usage/Cost assertions.
- Dashboard Edge browser acceptance and API failure/empty-state screenshots.
- Codex CLI real process E2E. External API calls remain NOT_RUN without credentials.
- Production fallback state machine integration. Existing routing and handoff tests pass, but this is not proof of end-to-end fallback.
- R26 default parallel root-cause fix.
- Multi-Worker isolation, two-hour Soak, crash recovery and final acceptance.

Quota consumption: UNKNOWN. No reliable quota telemetry is available.

Git branch `p3-14-06-cost-worker-batch`. Latest commit `aa2a90e`. Working tree CLEAN.
