# UI-05-P1-01 AI 智能体运行时权限强制执行报告

- 基线：`feature/ui-v1.5-settings-onboarding` @ `a81fb38`
- 开发分支：`feature/ui-v1.5-agent-runtime-permissions`
- Worktree：`E:\codex\Multi-AI-Studio-ui05-perm`
- 最终 HEAD：`9aafd18`
- 工作区：提交后 CLEAN
- 仅使用 Scripted Provider；未调用真实付费模型

---

## 1. 修改文件

```text
src/core/agent-permissions.ts     统一权限守卫、路径/符号链接/终端/网络校验
src/core/types.ts                 Task 权限快照、PermissionAudit、工具扩展
src/core/store.ts                 权限审计持久化
src/core/agent-runtime.ts         Legacy/Worker 运行时权限检查与审计
src/core/task-executor.ts         权限拒绝 blocked / permission_denied
src/worker/worker-main.ts         Worker 文件/删除/Git/终端/网络守卫 + 审计
src/core/worker/worker-supervisor.ts  runId 传递
src/core/settings-center.ts       Agent 权限快照返回
src/core/orchestrator.ts          Agent 快照注入、Agent 生命周期解析
src/server.ts                     生命周期解析、权限审计 API 数据
dashboard/index.html              权限状态/拒绝记录区域
dashboard/settings.js             权限生效标识、审计列表、高风险变更确认
scripts/ui-05-settings-check.js   重启权限配置证据
tests/ui05-agent-permissions.test.ts 7 项专项测试
docs/evidence/ui-05-agent-runtime-permissions/
```

未修改 BudgetManager、ReviewGate、65/70/75 阈值、T003 续接核心、T006 预算状态机、Provider 路由。

---

## 2. 权限执行架构

```text
Agent 配置（SettingsCenter）
  → Task 权限快照（agentProfileId / agentPermissions / agentLifecycle）
  → Scheduler 任务执行
  → AgentRuntime 工具端口检查
  → Worker 进程二次检查（文件/删除/Git/终端/网络）
  → PermissionAudit 持久化
  → UI 最近拒绝记录
```

原则：

- 已配置 Agent 未配置权限 → 拒绝；
- Agent 非 ENABLED → 拒绝；
- 权限服务/生命周期查询异常 → 拒绝；
- 文件路径/符号链接越界 → 拒绝；
- 终端命令不在 `git/node/npm` 白名单或含危险字符 → 拒绝；
- 网络只允许 HTTP(S)，禁止本机/私网；
- `permission_denied` 为 blocked，不重试、不 Fallback；
- 旧任务没有权限快照时标记 `legacy` 兼容；新配置 Agent 不享有该兼容通道。

---

## 3. 15 项测试结果

| # | 场景 | 结果 |
| --- | --- | --- |
| 1 | 只读 Agent 读取文件 | PASS（权限守卫） |
| 2 | 只读 Agent 修改文件 | PASS（真实 Orchestrator/AgentRuntime 写入被拒绝） |
| 3 | 只读 Agent 删除文件 | PASS（权限守卫拒绝） |
| 4 | 无终端权限执行命令 | PASS（权限守卫拒绝） |
| 5 | 无网络权限发起请求 | PASS（权限守卫拒绝） |
| 6 | 有权限 Agent 执行允许操作 | PASS |
| 7 | 路径穿越 | PASS |
| 8 | 符号链接越界 | PASS（Windows junction） |
| 9 | Fixer 继承父任务权限 | PASS（createFixTask 保留快照） |
| 10 | 续接 Worker 不获得额外权限 | PASS（ContextManager spread 保留快照） |
| 11 | Fallback 不绕过权限 | **PARTIAL**：任务快照不会被 provider 切换清除，但没有专门 Fallback E2E |
| 12 | 权限服务异常默认拒绝 | PASS（缺失权限 / ERROR 生命周期均拒绝） |
| 13 | 拒绝后 Task/Run 状态 | PASS（Task Blocked、Run failed/permission_denied） |
| 14 | 权限拒绝记录持久化 | PASS（Store permissionAudits） |
| 15 | Electron 重启后权限配置仍有效 | PASS（第二个 Electron 进程读回 Agent 权限） |

### 关键实测

```text
Task status: Blocked
Run errorCode: permission_denied
Audit: allowed=false, operation=file.write
File blocked.js: 未创建
后续重试/Fallback: 无
```

---

## 4. 权限审计

`PermissionAudit` 保存：

```text
agentId
agentProfileId
taskId
runId
projectId
operation
target
allowed
reason
rule
time
```

设置页“最近权限拒绝”读取后端审计；Agent 卡片在 ENABLED + 测试通过时显示“运行时权限已强制执行”。

---

## 5. Electron

```text
agents-enabled.png         运行时权限已强制执行标识
runtime.png                上下文/预算
restart.json               重启后权限配置
restart-settings.png       重启设置页
```

分辨率：1280×800、1440×900、1920×1080；浅色/深色均通过 UI-05 原 E2E 矩阵。

![权限生效的 Agent](E:/codex/Multi-AI-Studio-ui05-perm/docs/evidence/ui-05-agent-runtime-permissions/agents-enabled.png)

---

## 6. Build / 全量测试

```text
npm run build = PASS
npm test = 259/259 PASS
```

- 原有 252 项全部通过；
- 新增 7 项权限专项测试。

证据：

```text
docs/evidence/ui-05-agent-runtime-permissions/full-test.txt
```

---

## 7. 新发现问题 / 未完成

### P1

- **Fallback 专项 E2E 未完成**：代码上 provider 切换不会清除权限快照，但本批未对真实 Fallback 链路做独立验证。
- **Integrator 路径未做独立权限门禁 E2E**：本次主要覆盖 Worker/Fixer/续接；Integrator 仍需要专用 Agent 权限快照和测试。
- 旧任务保持 legacy 兼容，这是有意保留的向后兼容通道；新配置 Agent 不走该通道。

### P2

- 权限审计 UI 仅显示最近拒绝记录，尚无完整筛选/导出；
- Worker 权限审计由 AgentRuntime 汇总写入 Store，进程异常退出时可能丢失最后一条审计（best effort）；
- 终端工具采用命令白名单，不是完整沙箱。

---

## 8. 结论

```text
UI-05-P1-01 = PARTIAL
```

文件读/写/删除、Git、终端、网络守卫，路径/符号链接、Fixer/续接继承、拒绝状态和审计持久化已实际验证；Fallback 和 Integrator 的独立运行时验证尚未完成，所以不能把 P1 标记为全部关闭，也不能把 UI-05 标记为 DONE。

本批停止，不启动 UI-06。
