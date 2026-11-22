# BATCH-22 Integrator fix report

Status: FIXED

## Root cause

Planner stored a valid default acceptance on the integration PlannedTask, but `AutonomousOrchestrator.integrate()` read only `plan.scan.testCommand`. Projects without discovered tests therefore returned `未发现可执行验收命令` even when the plan carried an executable file-check command.

## Production fix

Integrator now resolves its command from the integration PlannedTask acceptance first, then task acceptance, then the scan command. It still executes the command with the integration workspace, captures the real exit code and preserves failure behavior.

## Real E2E

- DeepSeek local HTTP provider returned 500.
- Production fallback created a second real Worker.
- Qwen local HTTP provider succeeded.
- Integrator executed the planned acceptance command.
- Orchestrator final status became `completed` and the event stream contains `集成测试通过`.

Evidence: `docs/evidence/v1-batch22-integrator-fixed.txt`.
