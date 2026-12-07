# P2-05 进程监管与安全加固（实施记录）

> 状态：Job Object / 进程树 / 心跳 / 恢复 / 预算 / 审批 / 跨重启 已实现并验证。
> 未开发：C2/C3；未改变 P2-02 Provider 接口。
> 当前 HEAD 基线：`7aaf2c4`（P2-V01 报告）之后的 P2-05 工作提交见文末。

## 1. Windows Job Object

`tools/JobKeeper/JobKeeper.cs` 编译为 `tools/JobKeeper.exe`（.NET Framework 4.x，无需额外运行时）。

- 创建 Job Object，设置：
  - `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`
  - `JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 128`
- 命令协议（stdin/stdout）：
  - `assign <pid>`：OpenProcess + AssignProcessToJobObject
  - `list`：QueryInformationJobObject 返回所有成员 PID
  - `contains <pid>`：IsProcessInJob
  - `kill`：TerminateJobObject
  - `exit`：关闭 Job 句柄（KILL_ON_JOB_CLOSE）
- **父进程崩溃**：JobKeeper 的 stdin 管道关闭 → ReadLine 返回 null → 关闭 Job → 杀死全部后代。
- **JobKeeper 崩溃**：Job 句柄关闭 → KILL_ON_JOB_CLOSE 杀死后代。

实际验证（`tests/jobkeeper.test.ts`）：

- assign 后派生的 grandchild `CONTAINS=true`；
- `list` 返回 parent/grandchild；
- `kill` 后全部消失；
- 父进程强退后 grandchild 被清理；
- `runProcess` 返回 `supervised: true`。

## 2. 统一进程树

- `runProcess`（验收测试、Codex CLI、真实命令）默认先启动 JobKeeper，再 spawn 子进程并立即 `assign`；
- 若 JobKeeper 不可用或 assign 失败：返回 126 / 终止子进程，**fail closed**；
- ConPTY VisualSession 使用 **suspended ConPtyHost**：`CreateProcessW(CREATE_SUSPENDED)` → `AssignProcessToJobObject` → `ResumeThread`，不存在创建后 assign 的 ConPTY 竞态；
- `VisualSession.supervised=true`、`jobKeeperPid` 显示 ConPTY host 进程；
- Host 退出/Node 断开 TCP：Job 关闭，shell 及后代被杀。
- `stop` 先 `TerminateJobObject`，再关闭 terminal；
- `detach` 不关闭 JobKeeper，后台继续。

**残留竞态**：`runProcess` 的普通命令仍是 spawn 后 assign；如果命令在 assign 前瞬间派生后代，极短窗口内可能先行逃逸。ConPTY 已通过 suspended host 消除该竞态；普通命令的 suspended launcher 仍需后续实现。

## 3. 异常退出与跨应用重启

- Electron 不再在进程内启动 Supervisor；新增 `src/supervisor-main.ts`，由 Electron 以 detached 方式启动。
- Supervisor 持有：
  - HTTP server
  - VisualSessionManager / ConPTY / JobKeeper
  - state Store
- Electron 关闭/强杀后 Supervisor 继续运行；重新启动 Electron 通过 `data/supervisor.json` + `/api/health` 复用同一 Supervisor。
- `desktop/main.js` 的 `--attach-test=<sessionId>` 用于跨重启 E2E：新 Electron 进程重新 attach 旧 PTY 并截图。

实际验证（`scripts/cross-restart-test.js`）：

| 断言 | 结果 |
| --- | --- |
| sessionRunningBeforeRestart | ✅ |
| beforeHistory | ✅ |
| electronStarted | ✅ |
| supervisorSurvivesElectron | ✅ |
| sessionSurvivesElectron | ✅ |
| historySurvivesElectron | ✅ |
| electronReopened | ✅ |
| attachRestoredHistory | ✅ |
| attachWindowTitle | ✅ |
| missingSessionRejected | ✅ |
| agentExitState | ✅ |
| stoppedSessionRejected | ✅ |

证据：`runs/restart-test/report.json`、`runs/restart-test/attach-report.json`、`shots/restart-attach.png`。

## 4. 心跳看门狗

`Scheduler` 新增：

- `watchdogIntervalMs`（默认 1000ms）；
- 读取每个 Running task 最新 Run 的 `heartbeatAt`；
- 超过 `heartbeatTimeoutMs`（默认 30000ms）时：
  - abort controller；
  - `finish` 为 timeout；
  - 记录 `task_heartbeat_timeout`；
  - 按重试策略进入 Retrying/Failed。
- `finish` 增加 running 存在性保护，防止看门狗与执行器重复收尾。

测试：`心跳超时触发看门狗并终止任务`。

## 5. 任务恢复与孤儿

- `startServer` 启动时执行 `recover(store)`：
  - Running → Ready；
  - 未结束 Run → crashed；
  - 记录恢复点；
- 不自动重跑；需要用户/编排器显式继续；
- JobKeeper 的 stdin-close 机制是孤儿清理的第一层；
- Supervisor 被 SIGTERM/SIGINT 时 `server.close()` → `visual.stopAll()` → 终止 Job/PTY。

## 6. API 预算硬限制

`src/core/budget.ts` + `config/budget.json`：

- 每日调用数 / 每日费用；
- 单任务调用数 / 单任务费用；
- 在 `AgentRuntime` 调用 Provider **之前** `preflight`；
- 超限返回 `errorCode=budget`、`blocked=true`，不调用 Provider；
- 仅真实 provider 生效；scripted 不消耗预算。

测试：`预算硬限制在调用 Provider 前拒绝`。

## 7. 危险操作审批

`src/core/approvals.ts` + `/api/approvals`：

- `pending/approved/denied`；
- `POST /api/approvals/:id/decision {approved, by, reason}`；
- 审批是唯一入口，审批本身不执行命令；
- 现有文件策略违规仍记录 Approval；
- 终端命令策略（见下）对危险命令直接拒绝并记录，不自动执行。

## 8. 终端权限

`src/core/visual/terminal-policy.ts`：

- 固定 cwd，禁止 `cd/chdir/pushd/popd`；
- 禁止绝对路径、`..`；
- 禁止 `| & > < ;` 与反引号；
- 禁止 del/rm/format/powershell/cmd/curl/wget 等；
- `node` 只允许 `node --test` 或相对 `.js`；禁止 `-e`；
- `npm` 只允许 test/build；
- `git` 只允许 status/diff/log/show/rev-parse；
- Agent 不得 `type` 文件、不得 `exit`、不得 `set/whoami`；
- 人工与 Agent 使用不同策略；
- 违规：发送 Ctrl+C，写 `terminal_policy_blocked` ActionLog，并创建 pending 审批；
- **敏感输入采用上下文抑制**：标记 sensitive 后的一小段回显/输出整段替换为“敏感输入回显已隐藏”，不依赖密码格式正则；普通输出再做正则 best-effort 脱敏。

**重要限制**：ConPTY 是真实用户 shell，命令白名单不能构成文件系统沙箱；`node relative.js` 仍可执行任意代码。要满足“文件访问限制”，需要 OS 级低权限账户/AppContainer/VM（C3 前置）。当前已禁止最直接的绕过路径，但不能宣称完整文件隔离。

## 9. P2-V02 终端

- xterm.js 5.5 + fit addon（`dashboard/vendor/`）；
- ANSI 颜色/光标/控制字符；
- 独立滚动（xterm scrollback 8000）；
- 历史 snapshot + SSE 实时输出；
- 真实键入 → `/input`（逐字符）；
- resize → `/resize`；
- 关闭窗口 detach，重启 attach；
- 多 Agent 独立。

测试：

- `npm run visual:test`：14/14 断言，含 ANSI 与任意格式敏感文本抑制。
- `npm run dashboard:test`：Dashboard 按钮真实点击 E2E，11/11。
- `npm run restart:test`：跨 Electron 重启 12/12。
- `npm test`：79/79。

证据：

- `docs/evidence/unit-tests-p2v2.txt`
- `docs/evidence/visual-test-report.json`
- `docs/evidence/dashboard-test-report.json`
- `docs/evidence/restart-test-report.json`
- `docs/evidence/restart-attach-report.json`
- `docs/evidence/restart-attach.png`
- `docs/evidence/visual-beta.png`（ANSI 颜色 + 密码脱敏）

## 10. 已知限制

1. `runProcess` 普通命令仍存在 spawn 后 assign 的极短竞态（ConPTY 已消除，见 §2）。
2. 终端策略不是 OS 文件沙箱。
3. xterm 历史在内存 + terminal.log；跨 Supervisor 重启不恢复旧 PTY（JobKeeper 会清理，不会假装恢复）。
4. node-pty `AttachConsole failed` 辅助进程噪音仍在（不影响退出码）。
5. 审批 UI 已接入 Dashboard；审批通过后不会自动重放终端命令，需要人工重新输入。
6. Supervisor 首次由 Electron 启动时，detached 子进程可能持有开发环境 npm 管道；`desktop:capture` 已做显式清理，正常 GUI 启动不受影响。

## 11. Git 检查点

- `0a9288e` feat(supervisor): P2-05 Job Object, watchdog, recovery, budget and approvals
- `018e71a` feat(visual): P2-V02 xterm terminal, dashboard E2E and cross-restart
- 本文件后续提交：docs: record P2-05/P2-V02 evidence（以 `git log` 最新为准）
