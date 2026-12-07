# 安全恢复：interrupted run 不再直接改 running

## 1. 恢复 API

```text
GET  /api/orchestrator/runs/:id/recovery   -> assessment
POST /api/orchestrator/runs/:id/recover    -> { confirm:true } 才执行
```

流程：

1. 只接受 `status=interrupted`；
2. 检查 `orchestrationId` 范围内的任务；
3. 已完成任务必须有通过的测试记录；
4. Failed/Blocked/Cancelled 任务拒绝自动恢复；
5. 检查任务进程 PID（若仍存活则拒绝重复启动）；
6. 检查工作区路径和 `.git`；
7. Running 任务必须有 checkpoint；
8. 未完成但安全的 Pending/Ready 任务才恢复；
9. 不会重新 materialize 新任务；只续接已有任务；
10. 恢复时沿用原 `plannerMode/reviewerMode/allowScripted/providerOverride`（持久化在 run 上）；
11. 已完成任务不重复 review；已有 Review 不重复创建 Fixer；
12. 复用现有 integration worktree，避免重复创建。

`assessment.canResume=false` 时返回 409，不允许 `confirm=true` 绕过。

## 2. 恢复执行

`AutonomousOrchestrator.resume(projectId, goal)`：

- 只取 `orchestrationId` 匹配的任务；
- Running → Ready（仅当 assessment 通过）；
- Scheduler 运行未完成/修复任务；
- Review 只处理没有 review 的任务；
- 复用 Git 分支/worktree；
- 集成测试通过后才完成；
- 已完成的开发任务不会重新执行。

## 3. 实际测试

`tests/orchestration-service.test.ts`：

- 完成一次正常 run；
- 人工添加一个未完成任务并标记 run `interrupted`；
- `GET recovery` 返回 canResume=true；
- `POST recover confirm=true`；
- 恢复后任务真实执行并 Completed；
- **服务重启后**再次构造 interrupted + 未完成任务；
- 重启后的服务再次通过 assessment + recovery；
- 新任务 Completed，旧任务不重复 review/fixer。

## 4. 限制

- 进程检查依赖 run.pid；当前 AgentRuntime 只在部分 Provider 记录 pid，无法检查的情况依赖 checkpoint/worktree（不再直接假设安全）。
- 恢复不会自动恢复已断开的 Provider HTTP 流；它续接的是任务/工作区/检查点，不是旧 TCP/PTY。
- 集成工作区复用后，旧分支可能已合并；新分支会再 merge。
