# V1.0 Batch 14 report

Status: PARTIAL

## Completed

- Added and ran a real HTTP production-path E2E for OpenAI and Qwen.
- Each case uses `POST /api/workers`, the existing OrchestrationService, AgentRuntime worker mode, real Windows Worker processes, the selected Provider Adapter and a local deterministic HTTP Provider.
- Verified automatic Usage IPC, Worker identity, provider/model, tokens, `/api/usage` readback and restart persistence for both providers.
- Added a temporary cost-policy configuration with explicit test prices and queried `/api/cost-policy`.
- Build passed.

## Evidence

- GPT/Qwen automatic Worker E2E: `docs/evidence/v1-batch14-gpt-qwen-auto.json` and `.txt`.
- DeepSeek automatic Worker E2E remains `docs/evidence/v1-batch13-auto-usage.json`.

## Not run or incomplete

- Full known-price `costUsd` assertion through the Worker API report: PARTIAL. The worker Usage chain and policy price inventory are present, but `/api/costs` uses the separate budget price configuration and reports unknown when that price source is absent.
- Production Fallback first-fail/second-success, all-fail, budget-block and restart ledger: NOT_RUN.
- Edge browser interaction, screenshots and DOM/API comparison: NOT_RUN.
- Authenticated Codex model execution: NOT_RUN.
- Full serial/default parallel suites: prior HANG evidence retained and not repeated.
- R26, multi-Worker, Soak and final release remain deferred.

Quota consumption: UNKNOWN.
