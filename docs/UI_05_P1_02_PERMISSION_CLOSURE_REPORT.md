# UI-05-P1-02 Fallback 与 Integrator 权限安全闭环报告

- 基线：`feature/ui-v1.5-agent-runtime-permissions` @ `7d70804`
- 分支：`feature/ui-v1.5-agent-permission-closure`
- Worktree：`E:\codex\Multi-AI-Studio-ui05-perm-close`
- 最终 HEAD：`76fff3e`
- 工作区：提交后 CLEAN
- 仅使用 Scripted Provider；未调用真实付费模型

---

## 1. 修改文件

```text
src/core/orchestrator.ts              Fallback 权限快照、Integrator 独立选择与门禁
src/core/settings-center.ts           默认 Integrator Agent 独立权限
src/server.ts                         agentSelector 按角色选择
src/core/worker/worker-supervisor.ts  scripted Worker 测试类型
src/worker/worker-main.ts             scripted Worker 权限测试入口
tests/ui05-p1-02-closure.test.ts      5 项 Fallback/Integrator/Worker 专项测试
scripts/ui-05-settings-check.js       权限审计 UI + 重启证据
docs/evidence/ui-05-p1-02-permission-closure/
docs/UI_05_P1_02_PERMISSION_CLOSURE_REPORT.md
```

未修改 BudgetManager、ReviewGate、65/70/75 阈值、T003 续接核心、T006 预算状态机、Provider 路由。

---

## 2. Fallback 执行链

```text
Orchestrator
→ Scheduler
→ AgentRuntime / WorkerSupervisor
→ 首次 Provider 超时
→ AgentHandoffCoordinator 选择 Codex
→ 同一 Task 改 provider
→ agentProfileId / agentPermissions / agentLifecycle 不变
→ 后续 Worker 读取原只读快照
→ writeFile 被 PermissionGuard 拒绝
→ Task Blocked / Run failed / permission_denied
→ 不 Retry、不再 Fallback
```

关键测试：

- Provider 首次失败 → Fallback 成功触发；
- 切换后权限快照完全保留；
- Fallback 后写入 `src/blocked.js` 被拒绝且文件不存在；
- `permission_denied` 后任务 Blocked；
- 权限审计写入 Store；
- WorkerSupervisor 真实进程内同样返回 `permission_denied`。

---

## 3. Integrator 权限架构

新增独立默认身份：

```text
agent-integrator
permissions:
  project.read
  file.read
  file.write
  git
  terminal
  task.integrate
```

集成入口在实际 merge/测试之前检查：

1. Agent 是否 ENABLED；
2. 测试是否通过（默认模板通过）；
3. 权限快照是否存在；
4. `task.integrate`；
5. `git`；
6. `file.write`；
7. `terminal`；
8. 生命周期查询异常 → `ERROR` → 拒绝；
9. 没有可用 Integrator → 拒绝，不落入 legacy；
10. 权限失败 → Task Blocked，不 merge、不 commit、不跑集成测试。

选择器存在但无可用 Integrator 时明确阻断，只有完全没有选择器的旧测试/旧任务才使用 legacy。

---

## 4. 权限映射表

| 操作 | 权限 |
| --- | --- |
| 项目读取 | `project.read` |
| 文件读取 | `file.read` |
| 文件创建/修改 | `file.write` |
| 文件删除 | `file.write`（操作审计为 `file.delete`） |
| Git / Merge / Commit | `git` |
| 终端 / 集成测试 | `terminal` |
| 外部网络 | `network` |
| 项目集成 | `task.integrate` |
| 任务创建 | `task.create` |

---

## 5. E2E 结果

### Fallback / Worker

```text
PASS  Fallback 正常触发并保留权限快照
PASS  Fallback 后只读写入被阻止
PASS  Task Blocked / Run failed
PASS  permission_denied 不 Retry / 不再 Fallback
PASS  PermissionAudit 持久化
PASS  WorkerSupervisor 进程内只读写入被阻止
```

### Integrator

```text
PASS  缺 task.integrate → Blocked
PASS  缺 git/file.write → 权限检查拒绝
PASS  生命周期/权限服务异常 → 默认拒绝
PASS  有完整权限 → 集成成功
PASS  拒绝后项目 HEAD 不变（无未授权 Commit/Merge）
PASS  拒绝记录持久化
PASS  Electron 重启后权限配置与审计一致
```

### 真实全链路

`npm run ui03:test` PASS：真实 Orchestrator + WorkerSupervisor + Integrator 成功链。

---

## 6. 未授权操作证据

- 只读 Agent 写 `src/blocked.js`：文件不存在；
- 缺 `task.integrate` 的 Integrator：Task Blocked，项目 HEAD 前后一致；
- 错误路径没有调用 merge/commit；
- 权限审计记录 `allowed=false`。

---

## 7. 正常集成成功证据

- `tests/ui05-p1-02-closure.test.ts`：默认 Integrator 完成真实 integration 方法；
- `npm run ui03:test`：完整成功/失败双路径，成功路径 Integrator 完成；
- 264/264 全量测试通过。

---

## 8. PermissionAudit

保存字段：

```text
agentId, agentProfileId, taskId, runId, projectId,
operation, target, allowed, reason, rule, legacy, at
```

UI “最近权限拒绝”读取真实 Store 审计；截图：

```text
permission-audit.png
```

---

## 9. Electron 截图

```text
docs/evidence/ui-05-p1-02-permission-closure/
  agents-enabled.png
  permission-audit.png
  restart-settings.png
  restart.json
  light/dark × 1280/1440/1920
  interaction.json
  ui03-integration.log
```

![权限生效与集成 Agent](E:/codex/Multi-AI-Studio-ui05-perm-close/docs/evidence/ui-05-p1-02-permission-closure/agents-enabled.png)

![权限拒绝审计](E:/codex/Multi-AI-Studio-ui05-perm-close/docs/evidence/ui-05-p1-02-permission-closure/permission-audit.png)

---

## 10. Build / 全量测试

```text
npm run build = PASS
npm test = 264/264 PASS
npm run ui03:test = PASS
npm run ui05:test = PASS
```

原有 252 项全部通过；新增 12 项权限/Fallback/Integrator 测试。

---

## 11. 旧任务兼容

- 旧任务无 `agentProfileId` 时仍标 `legacy`，保持 T001–T006 数据可用；
- 新 Agent 任务必须带权限快照；
- 选择器存在但无 Agent 时新任务拒绝，不进入 legacy；
- Fallback、Fixer、续接、Integrator 均保留同一快照或不提升权限。

---

## 12. 新发现问题

无新增未解决权限 P0/P1。

观察项：

- Integrator 拒绝测试走真实 `integrate` 入口，但未启动完整 planner→scheduler 全链拒绝场景；正常全链由 UI03 E2E 覆盖。
- Fallback 的 WorkerSupervisor 进程权限由独立 Worker 专项测试覆盖，未在 Fallback 进程中重复同一写入。

---

## 13. 未完成事项

UI-05 其他非权限项仍保持原状态：

- 预算参数编辑；
- Electron 自动更新安装；
- 完整人工协作计划编辑。

这些不属于 P1-02，但意味着 **UI-05 整体仍为 PARTIAL**。

---

## 14. 结论

```text
UI-05-P1-01 = DONE
UI-05-P1-02 = DONE
UI-05 = PARTIAL（其他非权限项）
```

Fallback 与 Integrator 权限链已闭环；不启动 UI-06。
