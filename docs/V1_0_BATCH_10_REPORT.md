# V1.0 Batch 10 report

Status: PARTIAL

## Completed

- Added a real Worker E2E covering OpenAI and Qwen adapters independently.
- Each case starts a local deterministic HTTP Provider, launches a real Windows Worker, runs worker-main and TaskExecutor, invokes the selected Adapter, receives a file edit and token usage, and verifies the file and acceptance result.
- Evidence records provider, model, Worker PID/Host PID, task result, input/output usage and written file.
- Build passed.

## Evidence

- GPT/OpenAI and Qwen Worker E2E: `docs/evidence/v1-batch10-gpt-qwen-e2e.json`.
- Raw output: `docs/evidence/v1-batch10-gpt-qwen-e2e.txt`.
- DeepSeek Worker E2E remains in `docs/evidence/v1-batch09-worker-provider.json`.

## Not run or incomplete

- Worker API/Dashboard Usage and Cost readback: NOT_RUN.
- Full Fallback per-attempt Usage/Cost through a live Orchestrator run: PARTIAL. Existing controlled Handoff path remains the evidence.
- Edge browser operation, screenshots and DOM/API comparison: NOT_RUN.
- Authenticated Codex model execution: NOT_RUN due chargeable execution risk. Local protocol and health evidence remain valid.
- Full serial/default parallel suites: prior HANG evidence retained and not repeated.
- R26, multi-Worker, Soak and final release remain deferred.

Quota consumption: UNKNOWN.

Next batch should connect the provider E2E usage to the HTTP Usage/Cost API and Dashboard, then run a deterministic multi-attempt Orchestrator fallback fixture and Edge acceptance.
