# V1.0 Batch 04 report

Status: PARTIAL

## Completed

- Added a real controlled Worker fixture test that waits for `running`, then verifies pause, resume and cancel against the real OS subprocess.
- Added a real abnormal-exit fixture using the Worker crash command and verified cleanup.
- Revalidated Scheduler/Handoff fallback through the execution path, including providerLocked and attempted-provider cycle protection.
- Revalidated build and targeted cost-routing integration.

## Evidence

- Worker lifecycle and fallback targeted tests: 11/11 PASS, `docs/evidence/v1-batch04-targeted.txt`.
- The fixture uses `WorkerSupervisor` and the real `SuspendedLauncher.exe`, not a mock process.
- HTTP lifecycle probe still contains success and restart history evidence, but its scripted orchestration control window remains too short for full API controls.

## Not run or incomplete

- Full HTTP pause/resume/cancel/timeout/abnormal lifecycle: PARTIAL. Direct real-process fixture passes; complete HTTP orchestration capture remains NOT_RUN.
- Worker Usage/Cost/Budget failure-attempt accounting: NOT_RUN as a complete production assertion.
- Edge browser actions, screenshots, API failure and empty-state evidence: NOT_RUN.
- Authenticated Codex CLI: NOT_RUN. Local process protocol coverage exists.
- Full Fallback per-attempt Usage and Cost persistence: PARTIAL. Controlled Scheduler/Handoff path passes, complete multi-provider accounting remains open.
- Full serial/default parallel suite: existing HANG evidence retained, not repeated.
- R26, multi-Worker and Soak remain deferred.

Quota consumption: UNKNOWN.

Next batch should expose the controlled fixture through the HTTP API or add a dedicated test-only fixture route, then complete Edge evidence and per-attempt Fallback accounting.
