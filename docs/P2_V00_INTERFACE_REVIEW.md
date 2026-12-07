# P2-V00 接口评审：C 模式可视化会话

> 状态：评审完成；P2-V01 骨架与 C1（ConPTY 终端）已实现并验证。
> 依赖：不影响 P2-02（Provider v2）/ P2-05（进程监管）。
> 参考：[C_MODE_ARCHITECTURE.md](./C_MODE_ARCHITECTURE.md)

## 1. 评审结论

| 项 | 结论 |
| --- | --- |
| 后台 Supervisor 与窗口分离 | ✅ 采用；窗口只观察/控制，不拥有任务生命周期 |
| 默认运行模式 | ✅ 后台多 Agent；可视化按需开启 |
| 独立终端 | ✅ 每 Agent 独立 ConPTY；node-pty 1.1.0 |
| 多窗口 | ✅ 每 Session 独立 Electron BrowserWindow |
| 关闭窗口 | ✅ 只 detach；不 stop Agent/PTY |
| 重新附着 | ✅ 同一 PTY 历史 + 终端日志 |
| 人工接管 | ✅ 先暂停 Agent 自动输入；Agent 输入被拒绝 |
| 输入租约 | ✅ InputBroker 原子租约；C1 不占物理输入 |
| 日志 | ✅ ActionLog seq + prevHash + hash；敏感输入脱敏 |
| 操作日志可追溯 | ✅ actions.jsonl + terminal.log |
| 独立身份 | ✅ 窗口显示 Agent ID / Provider / Model / Task / Status / Uptime / CWD / 最近操作 / 上下文 |
| C2/C3 | ⏸ 本轮不开发；设计保留 |

## 2. 核心接口（已实现）

### 2.1 VisualSessionManager

`src/core/visual/session-manager.ts`

```ts
create(spec: VisualSessionSpec): VisualSession
list(agentId?: string): VisualSession[]
get(sessionId: string): VisualSession | undefined
attach(sessionId: string): VisualSession       // 恢复观察，不改进程
detach(sessionId: string, windowId?: string)   // 只 detach，不 kill
writeInput(sessionId, data, source, sensitive)
takeover(sessionId, taskId?): TakeoverResult    // 暂停 Agent 自动输入
releaseTakeover(sessionId)
stop(sessionId, reason)                         // 显式停止，才 kill PTY
stopAll()
history(sessionId): string
verifyLog(sessionId): boolean
```

关键决策：

- `detach` 不调用终端 `kill`；
- `attach` 恢复同一 PTY 历史，不创建新终端；
- `stop` 是唯一的显式终止入口；
- 人工接管按 `agentId` 暂停，覆盖该 Agent 的所有会话；
- `source: 'agent'` 在暂停期间抛 `agent_paused`；`source: 'human'` 允许；
- 上下文 `contextUsage` 在 P2-08 前为 `not_tracked`，UI 显示“未统计”，绝不填假百分比。

### 2.2 InputBroker

`src/core/visual/input-broker.ts`

```ts
acquire(sessionId, agentId, devices, ttlMs, force?): Promise<InputLease>
tryAcquire(...): InputLease | null
renew(leaseId)
release(leaseId)
current()
forceTakeover(sessionId, agentId)
```

- 键鼠 + 剪贴板原子租约；
- 同一时刻最多一个持有者；
- 非持有者返回 `InputLeaseError('busy')`；
- TTL 自动释放；
- 强制转移仅用于人工接管，调用方必须先暂停 Agent。

### 2.3 VisualWindowManager

`src/core/visual/window-manager.ts` + `desktop/main.js` host

```ts
attach(sessionId): Promise<windowId>
closeWindow(windowId)      // 只 detach
handleWindowClosed(windowId)
focus(windowId)
list()
```

- `closeWindow` 永远不调用 `session.stop()`；
- Electron `BrowserWindow` 关闭触发 `session.detach`；
- 重新打开创建新窗口并 attach 原 session；
- 窗口标题包含 Agent/Provider/Model。

### 2.4 ActionLog

`src/core/visual/action-log.ts`

- 每条 `{seq, sessionId, agentId, type, at, data, prevHash, hash}`；
- `hash = sha256(prevHash + body)`；
- `verify()` 校验整条链；
- `redactSecrets` 写入前脱敏；
- 敏感输入 `data: '***REDACTED***'`；
- terminal.log 也使用脱敏后的数据。

## 3. 与 P2-02/P2-05 的边界

- 不改 `Provider` 接口、不改 `Scheduler` 状态机；
- VisualSession 不创建/完成 Task，只关联 `agentId/taskId`；
- P2-V02 的进程树最终交给 P2-05 的 Job Object；
- 本轮不做 C2/C3，不改变 GUI 输入坐标/租约语义；
- 不修改任何其他项目。

## 4. 实现状态

| 模块 | 状态 | 文件 |
| --- | --- | --- |
| 类型/接口 | ✅ | `src/core/visual/types.ts` |
| ActionLog | ✅ | `src/core/visual/action-log.ts` |
| InputBroker | ✅ | `src/core/visual/input-broker.ts` |
| ConPTY 终端 | ✅ | `src/core/visual/terminal.ts` |
| SessionManager | ✅ | `src/core/visual/session-manager.ts` |
| WindowManager | ✅ | `src/core/visual/window-manager.ts` |
| Server API/SSE | ✅ | `src/server.ts` |
| Electron 多窗口 | ✅ | `desktop/main.js` |
| 可视化窗口 UI | ✅ | `dashboard/visual.html/js/css` |
| Dashboard 打开终端按钮 | ✅ | `dashboard/app.js` |
| C2/C3 | ⏸ 未实现 | 设计保留 |

## 5. 已知限制

- ConPTY 是每 Agent 独立 PTY，但不等于 OS 安全沙箱；命令仍受 P2-05 Supervisor 约束；
- 终端窗口目前已显示文本，未上 xterm.js 的完整 ANSI/交互（P2-V02 后续）；
- 历史在内存 + terminal.log；应用重启后不会恢复旧 PTY（恢复会话是下一阶段）；
- node-pty 在 shell 退出时会打印 `AttachConsole failed` 辅助错误，不影响终端执行，但需在 P2-V02 处理日志噪音；
- C2/C3 未开发：当前 `takeover` 不申请物理输入租约（`lease: null`），只暂停 Agent 自动输入；
- Dashboard 打开终端按钮依赖 Electron `preload`，纯浏览器模式只读。

## 6. 验收映射

| 要求 | 证据 |
| --- | --- |
| A 两个独立 Agent 会话 | `runs/visual-test/report.json` sessions a/b |
| B 两个独立终端 | 两个不同 pid + 两窗口截图 |
| C 输出不串流 | `independentOutput=true` |
| D 关闭第一个窗口第二不受影响 | `closeDoesNotStop` / `otherWindowUnaffected` |
| E 关闭窗口后台继续 | 关闭后写入并出现 `AFTER_CLOSE` |
| F 重新打开恢复 | `reopenRestoresHistory=true` |
| G 人工接管禁止 AI 输入 | `agentInputRejectedDuringTakeover=true` |
| H 日志不含 Key/密码 | action/terminal log 扫描为 false |
