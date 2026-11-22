# V1.2-UI-BATCH-04 Acceptance

Date: 2026-11-22
Branch: feature/v1.2-ui-unified
HEAD at start: 83fbe36

## Local deterministic API E2E

PASS. Test server ran on port 7792 with `allowScriptedOrchestrator: true` and an isolated temporary Git project. The run completed with `status=completed`, `provider=scripted`, `realAi=false`. Integrator acceptance passed with `node --test test/app.test.js` and `exitCode=0`. The integration worktree file contained `module.exports = 2`, and Git diff matched the disk content.

Evidence files are in `work/v12-batch04/evidence/`.

## Electron

PASS for actual Electron surface loading and window controls. The Electron window titled `Multi-AI Dev Console` loaded the V1.2 command center and DevOps workspace. Accessibility inspection exposed the project selector, refresh workspace, generate plan, refresh Git Diff, and run AI coding task controls. The window was maximized and the title-bar action changed to `还原`, proving maximize state. The window was restored afterward.

The inspected Electron instance pointed at its own authenticated supervisor on port 57749 and showed an existing demo project. It was not the isolated port-7792 temporary project, so the complete click-through mutation flow was not counted as an Electron E2E pass.

## Edge

NOT_COMPLETED. The Windows computer-use layer stopped before Edge URL/state inspection because it could not determine the current browser URL with sufficient confidence. No Edge click-through, screenshot, DOM, or browser acceptance claim is made.

## Security boundary

`allowScriptedOrchestrator` is opt-in on `ServerOptions`. The default remains disabled, and the route still requires `body.testMode=true`. The isolated test server explicitly enabled it. No paid provider was called.
