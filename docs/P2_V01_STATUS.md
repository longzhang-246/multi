# P2-V01 实施状态：VisualSessionManager / InputBroker / ConPTY

> 时间：2026-11-21 09:27（Asia/Shanghai）
> 基线：`E:\codex\Multi-AI-Dev-Console`
> 本轮范围：P2-V00 接口评审 + P2-V01 骨架 + C1 ConPTY 独立终端/多窗口/detach
> 未开发：C2 共享桌面 GUI、C3 隔离会话
> P2-02/P2-05 未改动

## 1. 实际完成

### 1.1 后端 Supervisor（独立于 Electron）

- `VisualSessionManager`：会话创建/列表/attach/detach/takeover/release/stop；
- 每个会话独立 ConPTY（`node-pty@1.1.0`）；
- 每个会话独立 pid、历史、terminal.log、actions.jsonl；
- `detach` 只改状态，不 kill PTY；
- `stop` 才终止 PTY；
- 人工接管按 Agent 暂停自动输入；
- 上下文未接入 token 统计，明确显示 `not_tracked`，没有伪造百分比。

### 1.2 InputBroker

- 键鼠/剪贴板原子租约；
- 第二个 Agent 获取租约被拒绝；
- 强制转移仅用于人工接管；
- TTL 自动释放。

### 1.3 多窗口

- 每个 VisualSession 独立 Electron BrowserWindow；
- 关闭窗口触发 detach，不终止会话；
- 重新打开 attach 原 session，恢复终端历史；
- 窗口标题/页面显示 Agent ID、Provider、Model、任务、状态、运行时间、CWD、最近操作、上下文。

### 1.4 安全日志

- ActionLog：seq + prevHash + hash 链；
- 敏感输入 `***REDACTED***`；
- terminal.log 落盘前脱敏；
- API Key/密码扫描：action log 与 terminal.log 均不包含测试密钥；
- 人工接管期间 Agent `writeInput(..., 'agent')` 抛错。

### 1.5 可视化 UI

- `dashboard/visual.html` + `visual.js` + `visual.css`；
- 实时 SSE 终端、命令输入、接管/释放、停止、关闭观察窗口；
- Dashboard Agent 卡片增加“终端”按钮，通过 Electron preload 打开独立窗口。

## 2. 测试结果

### 2.1 单元/集成测试

```text
npm test
# tests 27
# pass 27
# fail 0
# duration_ms 6055
```

证据：`docs/evidence/unit-tests-p2v.txt`

### 2.2 Electron 多窗口验收

```text
npm run visual:test
exit 0
```

`runs/visual-test/report.json`：

| 断言 | 结果 |
| --- | --- |
| independentOutput | ✅ true |
| closeDoesNotStop | ✅ true |
| otherWindowUnaffected | ✅ true |
| backgroundContinues | ✅ true |
| reopenRestoresHistory | ✅ true |
| agentInputRejectedDuringTakeover | ✅ true |
| humanInputAllowed | ✅ true |
| agentInputDidNotRun | ✅ true |
| actionLogHasNoSecret | ✅ true |
| terminalLogHasNoSecret | ✅ true |
| actionLogChainValid | ✅ true |
| windowIdentityIsolation | ✅ true |

关键事实：

- 两个独立 ConPTY pid（每次运行不同，真实值见 `runs/visual-test/report.json`）；
- 窗口：A、B 两个初始窗口，关闭 A 后重新打开得到第三个窗口；
- 关闭 A 后：A `detached`，B `running`；
- A 关闭后继续写入 `AFTER_CLOSE`，重开后历史存在；
- 人工接管 B 后 Agent 输入被拒绝，人工输入成功；
- 两个窗口标题/内容没有串流；
- ActionLog 链校验通过。

证据文件：

- `docs/evidence/visual-test-report.json`
- `shots/visual-alpha.png`
- `shots/visual-beta.png`
- `runs/visual-test/report.json`
- `runs/<session-id>/actions.jsonl`
- `runs/<session-id>/terminal.log`

### 2.3 逐项验收

| ID | 要求 | 结果 |
| --- | --- | --- |
| A | 同时创建两个独立 Agent 会话 | ✅ 两个 session/pid |
| B | 两个 Agent 独立终端 | ✅ 两个 ConPTY 窗口 |
| C | 两个终端输出不串流 | ✅ independentOutput |
| D | 关闭第一个窗口，第二个不受影响 | ✅ otherWindowUnaffected |
| E | 关闭观察窗口后台继续 | ✅ AFTER_CLOSE |
| F | 重新打开恢复观察 | ✅ reopenRestoresHistory |
| G | 人工接管时 AI 不得自动输入 | ✅ agentInputRejected |
| H | 日志无 API Key/密码 | ✅ action/terminal 扫描 |

## 3. 已知限制

1. **C2/C3 未实现**：当前 takeover 只暂停 Agent 自动输入，不申请物理键鼠租约（`lease: null`）；共享桌面 GUI 仍未开发。
2. **终端 UI 是纯文本**：ANSI 已剥离；尚未接 xterm.js 完整终端渲染。
3. **应用重启不恢复旧 PTY**：同一进程内 detach/attach 已验证；跨应用重启恢复留到 P2-V02。
4. **node-pty 辅助进程噪音**：shell 退出时 node-pty 打印 `AttachConsole failed`，不影响终端；P2-V02 处理。
5. **无 Job Object**：ConPTY/子进程仍依赖 P2-05 Supervisor；本轮未改 P2-05。
6. **history 内存上限 1MB**：超出截断；terminal.log 是追加文件。

## 4. 修改文件

- `src/core/visual/types.ts`
- `src/core/visual/action-log.ts`
- `src/core/visual/input-broker.ts`
- `src/core/visual/terminal.ts`
- `src/core/visual/session-manager.ts`
- `src/core/visual/window-manager.ts`
- `src/core/visual/index.ts`
- `src/server.ts`（visual API/SSE）
- `desktop/main.js`（多窗口/IPC/visual test）
- `desktop/preload.js`
- `dashboard/visual.html` / `visual.css` / `visual.js`
- `dashboard/app.js`（Agent 终端按钮）
- `tests/visual.test.ts`
- `package.json` / `package-lock.json`（node-pty）
- `docs/P2_V00_INTERFACE_REVIEW.md`
- 本文件

## 5. 下一阶段（P2-V02 后续）

- xterm.js 终端渲染 + resize；
- 历史持久化与跨应用重启恢复；
- 处理 node-pty 控制台列表辅助错误；
- 与 P2-05 Job Object 绑定进程树；
- 再进入 C2（共享桌面单输入租约），C3 需 RDS/VM 验证。

## 6. Git 检查点

- `6b1df16` feat(visual): P2-V01 session manager, input broker and ConPTY core
- `018cce0` feat(visual): P2-V02 ConPTY multi-window detach/attach and evidence
- `e687389` docs: refresh dashboard evidence after visual integration
