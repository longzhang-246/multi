# P2-V02 完成状态：xterm.js 真实终端与跨重启

> 状态：已完成本轮范围；未开发 C2/C3。
> 依赖：P2-05 Supervisor/Job Object 已完成并验证。
> 当前工作提交见文末。

## 1. 已完成

- xterm.js 5.5 + fit addon（本地 vendor，无 CDN 依赖）；
- ANSI 颜色（红/绿/蓝实测）；
- 光标、控制字符、清屏、回车换行；
- 独立滚动区（xterm scrollback 8000）；
- 终端历史：attach 时 snapshot + SSE 实时追加；
- 真实键入：xterm `onData` → `/api/visual/sessions/:id/input`；
- resize：xterm `onResize` → `/resize` → `ConPtyTerminal.resize`；
- 多 Agent 终端隔离；
- 关闭窗口 detach，不停止后台；
- 重新打开恢复历史；
- 跨 Electron 进程重启 attach 原 Supervisor/PTY；
- Dashboard Agent 卡片“终端”按钮真实点击 E2E；
- 终端输入命令策略（见 P2-05 §8）。

## 2. 实际测试结果

### 2.1 单元/集成

```text
npm test
# tests 59
# pass 59
# fail 0
```

### 2.2 可视化（真实 Electron 窗口）

```text
npm run visual:test
# ok=true
# 14/14 assertions
```

断言：

- independentOutput
- closeDoesNotStop
- otherWindowUnaffected
- backgroundContinues
- reopenRestoresHistory
- agentInputRejectedDuringTakeover
- humanInputAllowed
- agentInputDidNotRun
- ansiColorOutput
- actionLogHasNoSecret
- terminalLogHasNoSecret
- arbitrarySensitiveTextHidden
- actionLogChainValid
- windowIdentityIsolation

截图（ANSI 颜色 + 密码脱敏）：

![Agent Beta xterm](<../docs/evidence/visual-beta.png>)

### 2.3 Dashboard 按钮 E2E

```text
npm run dashboard:test
# ok=true
```

- Dashboard 找到 `.visual-open` 按钮；
- 点击后真实打开独立 Electron 窗口；
- 创建 VisualSession；
- 关闭窗口后 API 状态 `detached`，后台仍 running。

报告：`docs/evidence/dashboard-test-report.json`
截图：`docs/evidence/dashboard-visual.png`

### 2.4 跨 Electron 重启

```text
npm run restart:test
# ok=true
# 12/12 assertions
```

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

报告：

- `docs/evidence/restart-test-report.json`
- `docs/evidence/restart-attach-report.json`
- `docs/evidence/restart-attach.png`

## 3. 关键实现文件

- `dashboard/visual.html`
- `dashboard/visual.js`
- `dashboard/visual.css`
- `dashboard/vendor/xterm.js`
- `dashboard/vendor/xterm.css`
- `dashboard/vendor/addon-fit.js`
- `src/core/visual/session-manager.ts`（resize/attach/snapshot）
- `src/server.ts`（input/resize/events）
- `desktop/main.js`（多窗口/attach-test/dashboard-test/supervisor）
- `src/supervisor-main.ts`
- `scripts/cross-restart-test.js`
- `scripts/dashboard-e2e.js`

## 4. 明确限制

- 跨 Supervisor 重启不恢复**已经死亡**的 PTY；只能恢复存活 Supervisor 中的 PTY。这是“不能假装恢复”的要求。
- xterm 历史来自内存快照 + terminal.log；没有伪造旧输出。
- 终端策略不是 OS 文件沙箱；`node relative.js` 仍可能访问用户文件，需 C3/低权限账户。
- C2（共享桌面键鼠）与 C3（隔离桌面）未开发。

## 5. Git 检查点

- `0a9288e` P2-05 core
- `018e71a` P2-V02 xterm / Dashboard E2E / cross-restart
