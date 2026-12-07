# P2-05 安全补强：Supervisor Token / suspended ConPTY / 文件边界

> 状态：已实现并测试。未开发 C2/C3。
> 对应提交：见 `git log` 中 `security` 提交；本文件随代码提交。

## 1. Supervisor API 身份验证

### 凭据模型

- **Admin Token**：Supervisor 每次启动生成 `crypto.randomBytes(32)` → base64url（43 chars），只写入 `data/supervisor.json` 供 Electron 读取；不写日志。
- **Dashboard Token**：Electron 使用 Admin Token 调 `POST /api/auth/session {scope:'dashboard'}` 换取；TTL 15 分钟。
- **Session Token**：Electron 为每个视觉窗口换取 `{scope:'session', sessionId}`；TTL 15 分钟，绑定唯一 `sessionId + agentId`。
- Supervisor 重启：Admin 重新生成，所有 Dashboard/Session Token 只在内存，旧凭据全部失效。

### 调用方式

- Header：`Authorization: Bearer <token>` 或 `X-MDC-Token`；
- SSE：页面使用 `fetch` + ReadableStream，请求头携带 `X-MDC-Token`；不使用 EventSource query token；
- `/api/health` 不要求凭据，只用于探活；
- 静态 HTML/JS 不要求凭据，但页面自身必须带 token 才能取 API。

### 权限

| 凭据 | 权限 |
| --- | --- |
| admin | 全部 API |
| dashboard | `/api/state`、全局 SSE、审批、planner、handoff、visual 列表/创建；不能直接控制终端 |
| session | 只能访问绑定的 `/api/visual/sessions/<id>/*`；不能列出/创建其他会话；不能访问 state/审批 |

- session token 请求另一个 session → `403`；
- session token 请求 `/api/state` → `403`；
- 无 token → `401`；
- 旧 token 在新 Supervisor → `401`。

### Token 不进入日志

- `supervisor.log` 只记录 pid/url/启动停止；
- 服务端不打印请求 URL/token；
- Electron 不打印 token；
- 测试扫描 supervisor log 无 `token/Bearer/Authorization` 记录。

## 2. suspended ConPTY host

`tools/ConPtyHost/ConPtyHost.cs` → `tools/ConPtyHost.exe`：

1. `CreatePipe` 创建输入/输出管道；
2. `CreatePseudoConsole`；
3. `CreateProcessW(..., CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT, ...)`；
4. `AssignProcessToJobObject`；
5. 确认 assign 成功；
6. `ResumeThread`；
7. 失败：`TerminateProcess` + close Job，Node 侧不得到 READY。

- Job：`KILL_ON_JOB_CLOSE` + ActiveProcessLimit=128；
- 父进程/Node 断开 TCP：Host 终止 Job；
- Host 被杀：Job 句柄关闭，shell 及后代被杀；
- 设置 `STARTF_USESTDHANDLES` + `INVALID_HANDLE_VALUE`，避免父进程 stdout 重定向时子进程绕过 ConPTY；
- Host 检查 `TokenElevation`，提升权限时拒绝启动（exit 3）。

真实测试：

- `tests/conpty-host.test.ts`：READY、shell 存活、`whoami /groups` 为 Medium、输入输出 `HOST_OK`、杀 Host 后 shell 消失；
- `tests/visual.test.ts`：两个 suspended ConPTY 并行、ANSI、detach/attach、接管、脱敏；14/14。

## 3. 文件系统与进程权限

详见 [SECURITY_FS_ISOLATION.md](./SECURITY_FS_ISOLATION.md)。

已实现：

- `runProcess` 默认拒绝提升权限进程（exit 126）；
- ConPtyHost 拒绝 elevated token；
- `WorkspaceBoundary`：workspace root、protected paths、`..`、符号链接；
- `MDC_PROTECTED_PATHS`；
- `buildSafeEnv` 不传 `DEEPSEEK_API_KEY` 等业务凭据；
- 终端命令策略固定 cwd，禁止 cd/绝对路径/重定向/危险命令；
- 策略违规生成审批。

**未实现**：真正的 OS 文件沙箱。当前是 Medium 用户，同一用户仍可读取其他文件；`node relative.js` 仍可访问。低权限账户/AppContainer/VM 需要管理员 provisioning，不能静默绕过 UAC。

## 4. 测试与证据

```text
npm test
# tests 79
# pass 79
# fail 0
```

```text
npm run visual:test  # 14/14
npm run dashboard:test # 11/11
npm run restart:test   # 12/12
npm run desktop:capture # exit 0
```

证据：

- `docs/evidence/unit-tests-p2-security.txt`
- `docs/evidence/visual-test-report.json`
- `docs/evidence/dashboard-test-report.json`
- `docs/evidence/restart-test-report.json`
- `docs/evidence/restart-attach.png`

## 5. 限制

1. 本地 API 仍是 HTTP + token；未加 TLS。
2. Token 不进入页面 URL、SSE query、Referer 或访问日志；凭据由 Electron preload 通过 IPC 注入当前窗口。
3. 尚未实现低权限账户/AppContainer/VM；文件隔离不完整。
4. `runProcess` 仍是 spawn 后 assign（ConPTY 已消除该竞态）。
5. C2/C3 未开发。
