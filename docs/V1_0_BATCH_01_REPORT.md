# V1.0 Batch 01 report

Status: PARTIAL

## Worker

- Fixed the real production-path blockers found by HTTP evidence. The temporary project needed Git with a `main` branch, scripted execution needed `payload.files`, and the orchestration path was not forwarding `workerMode`.
- `POST /api/workers` now validates bounded relative payloads and enables Worker execution.
- A real Windows Worker completed through the HTTP service. PID, host PID, result and Usage requestId/attemptId were persisted.
- Restart history query passed. Old Supervisor control correctly returned 409 after restart.
- Full pause/resume/cancel/timeout/abnormal lifecycle remains NOT_RUN.

## Codex and four models

- Codex Provider already uses a real CLI process path with cwd, stdin/stdout/stderr capture, timeout, abort and cleanup through `runProcess`.
- Codex executable/authenticated CLI acceptance is NOT_RUN because this environment has no verified authenticated Codex CLI.
- DeepSeek, OpenAI, Codex and Qwen registry/cost/routing tests passed locally. External calls remain NOT_RUN without keys.

## Fallback

- Existing handoff path and failure classification were verified by 18 targeted tests.
- Added providerLocked protection and attempted-provider cycle protection to `AgentHandoffCoordinator`.
- Full production fallback with independent live Usage for every failed attempt and dashboard verification remains PARTIAL.

## Tests and evidence

- Build: TEST_PASS.
- Batch targeted tests: 14/14 PASS, `docs/evidence/v1-batch01-targeted.txt`.
- Real Worker API evidence: `docs/evidence/v1-worker-stage3-api-e2e.json`.
- Serial/default parallel full suite: HANG evidence retained in `docs/evidence/v1-mega-serial-full.txt`.
- Edge browser E2E and screenshots: NOT_RUN.
- Quota consumption: UNKNOWN.

R26/C-01, multi-Worker, Soak and final release acceptance remain deferred as requested.
