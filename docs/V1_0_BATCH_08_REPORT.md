# V1.0 Batch 08 report

Status: PARTIAL

## Completed

- Revalidated Worker-related BudgetManager, Usage, Cost Routing and Handoff integration without changing the existing Worker lifecycle implementation.
- Revalidated GPT supervisor and Qwen adapter local tests.
- Revalidated DeepSeek/OpenAI/provider adapter protocol tests.
- Revalidated the local Codex process protocol harness.
- Build passed.

## Evidence

- Combined cost, budget, fallback, provider and Codex protocol tests: 24/24 PASS, `docs/evidence/v1-batch08-targeted.txt`.
- Adapter and local HTTP protocol tests: 6/6 PASS, `docs/evidence/v1-batch08-adapter-targeted.txt`.
- Codex health remains authenticated from prior evidence, but no chargeable real model execution was started.

## Not run or incomplete

- Worker -> real HTTP Provider -> Usage -> Budget -> StateStore -> Dashboard E2E: NOT_RUN. Existing HTTP Worker fixture is synthetic and must not fabricate token usage.
- Per-attempt Fallback Usage/Cost through a live multi-provider Orchestrator run: PARTIAL. Controlled Scheduler/Handoff tests pass.
- Edge browser screenshots and real interaction: NOT_RUN.
- Authenticated Codex CLI execution: NOT_RUN due chargeable execution without a confirmed non-billing test mode.
- Full serial/default parallel suite: prior HANG evidence retained and not repeated.
- R26, multi-Worker, Soak and final release remain deferred.

Quota consumption: UNKNOWN.

Next batch should introduce a deterministic local HTTP Provider fixture into the existing Worker execution path, then capture real per-attempt Usage/Cost and perform Edge browser acceptance. Codex execution requires explicit cost approval or a non-chargeable mode.
