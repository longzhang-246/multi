# V1.2-UI-BATCH-05 Electron acceptance

Branch: `feature/v1.2-ui-unified`

## Result matrix

| Item | Result |
|---|---|
| Electron isolated temporary project | REAL_PASS |
| Project selection and path | REAL_PASS |
| Real file tree | REAL_PASS |
| Real source preview | REAL_PASS |
| Planner from UI | REAL_PASS |
| Explicit execution checkbox | REAL_PASS |
| Orchestrator Run from UI | REAL_PASS |
| Scripted Worker file modification | REAL_PASS |
| Integrator test | REAL_PASS |
| Final task status | REAL_PASS |
| Final code preview | REAL_PASS |
| Git Diff preview | REAL_PASS |
| Node test exit code | REAL_PASS |
| Edge browser click-through | NOT_RUN, Windows browser URL inspection remained blocked |

The isolated project was `V1.2 Batch05 Temp Project` under `work/v12-batch05/project`. The Electron supervisor used an isolated data directory and port. The UI plan changed `app.js` from `return 1` to `return 2`, the confirmed execution created a Run, the task center showed `scripted · Completed`, and the Integrator task also completed. The final code preview displayed `module.exports = function value() { return 2; };`. The Git Diff preview displayed the real `-return 1` and `+return 2` lines.

A production defect was found and fixed during this acceptance. The Electron supervisor inherited `electron.exe` as `process.execPath`, causing the test command whitelist to reject `electron.exe`. `scripts/run-desktop.js` now passes `MDC_NODE_EXEC_PATH`, and the supervisor uses that Node path. The workspace also now reads final source and Git Diff from the active integration Worktree instead of the unchanged project root.

No paid provider was called. The UI explicitly labels the run as `scripted` and `realAi=false` in backend state.
