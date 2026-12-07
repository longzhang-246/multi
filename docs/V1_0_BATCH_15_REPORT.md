# V1.0 Batch 15 report

Status: PARTIAL

## Completed

- Unified BudgetManager usage recording with CostPolicy price resolution.
- Automatic Worker Usage now resolves a provider model when planner output omits one.
- Known input/output prices are calculated from the shared CostPolicy price history and persisted as `costUsd`.
- Re-ran the real HTTP OpenAI/Qwen Worker path with deterministic prices.
- Verified automatic Usage, model identity, cost per provider/model, daily budget usage and restart persistence.
- Unknown prices remain unknown.
- Targeted cost and idempotency tests pass.

## Evidence

- Known-cost automatic Worker E2E: `docs/evidence/v1-batch15-cost-e2e.txt`.
- OpenAI/Qwen automatic Worker JSON: `docs/evidence/v1-batch14-gpt-qwen-auto.json`.
- Budget/cost targeted tests: `docs/evidence/v1-batch15-cost-targeted.txt`.

## Not run or incomplete

- Production Fallback success/failure/budget-block/restart ledger: NOT_RUN.
- Edge browser screenshots, DOM/API comparison and interaction: NOT_RUN.
- R26/C-01 root-cause repair: NOT_RUN.
- Multi-Worker production test: NOT_RUN.
- Two-hour Soak and crash recovery: NOT_RUN.
- Formal release package and final approval: NOT_RUN.
- Authenticated Codex model execution: NOT_RUN.

Quota consumption: UNKNOWN.

V1.0 is not APPROVED. The remaining work is the final integrated stage covering Fallback ledger, Edge acceptance, R26, multi-Worker, Soak, recovery, packaging and final regression.
