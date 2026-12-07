# V1.0 Batch 03 report

Status: PARTIAL

## Completed

- Added a configurable scripted provider delay environment hook for controlled Worker experiments.
- Rebuilt and re-ran the real HTTP Worker probe. Success, PID/host PID, result, Usage identifiers and restart history query remain observed.
- Re-ran the real process protocol harness and Scheduler/Handoff fallback integration tests.

## Not completed

- The HTTP probe still completed before the control polling window despite the delay hook. Pause, resume, cancel, timeout and abnormal-exit API evidence are NOT_RUN. No lifecycle result is being overstated.
- Edge browser automation, screenshots, API failure and empty-state evidence are NOT_RUN.
- Full production Fallback Usage/Cost persistence across multiple failed attempts remains PARTIAL. Existing controlled-provider Orchestrator/Scheduler tests pass.
- Authenticated Codex CLI remains NOT_RUN. The process harness is local protocol evidence only.
- R26/C-01, multi-Worker and Soak remain deferred.

## Tests

- `npm run build`: TEST_PASS.
- Worker, process harness and fallback targeted tests: 6/6 PASS, `docs/evidence/v1-batch03-targeted.txt`.
- Real HTTP Worker evidence: `docs/evidence/v1-batch03-worker-api.txt`.
- Full serial/default parallel runs: prior HANG evidence retained, not repeated.
- Quota consumption: UNKNOWN.

Next batch should use a dedicated long-running Worker command or controlled provider fixture that is proven to remain in `running` state before browser/API controls are exercised, then complete Edge evidence and full lifecycle assertions.
