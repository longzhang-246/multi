# P3-11 实施计划（待确认）

## 0. 前置

- 基线：`68545cb`
- 分支：`p3-11`
- 审计：`docs/P3_11_00_AUDIT.md`
- 本文件只定义方案，**不修改业务代码**；确认后才进入 P3-11-01。

## 1. 目标架构

```text
Supervisor (Node, 唯一 Store 写者)
  ├─ Qwen Commander (HTTP, 唯一总指挥)
  ├─ Scheduler / RunQueue / Budget
  ├─ ReviewGate / Final Reviewer / Integrator
  ├─ Handoff / Recovery
  └─ WorkerSupervisor
       ├─ Worker A (Node PID + Job) — Task/Provider/Worktree/Test/Commit
       └─ Worker B (Node PID + Job) — Task/Provider/Worktree/Test/Commit
```

- Qwen 的规划/分配/Review 仍在 Supervisor；
- DeepSeek/Qwen 执行 Agent 进入独立 Worker；
- ExecutionRouter 仍尊重 `providerLocked`，不能覆盖 Qwen 分配；
- Worker 不能直接写 Store；
- Codex 接入时复用同一 Worker 协议。

## 2. 核心边界

| 责任 | Supervisor | Worker |
| --- | --- | --- |
| Store | 唯一写者 | 不打开/不写 |
| Qwen 规划 | 是 | 否 |
| Provider HTTP | 否（执行类） | 是 |
| 文件写入 | 校验/记录 | 仅 claim 范围 |
| Git commit | 记录结果 | 在 worktree 执行并回报 |
| 测试 | 记录 | 执行并回报真实退出码 |
| Budget | 强制 preflight | 只上报 usage |
| Review/Final Review | 是 | 否 |
| Handoff/接管 | 是 | 否 |
| Worker 生命周期 | 是 | 否 |

## 3. 阶段与退出条件

### P3-11-01A：Worker 协议 + 单 Worker PoC

新增：

- `src/core/worker/worker-protocol.ts`
- `src/core/worker/worker-main.ts`
- `src/core/worker/worker-supervisor.ts`
- `tools/WorkerHost`（复用 Job Object/CREATE_SUSPENDED）

协议（JSONL，stdin/stdout）：

```text
Supervisor → Worker: init | execute | pause | resume | cancel | ping | shutdown
Worker → Supervisor: ready | heartbeat | phase | usage | checkpoint | diff | test | result | error
```

要求：

- Worker 启动后发送 `ready {pid, workerId}`；
- PID 是真实 Worker Node PID；
- WorkerHost 持有 Job，`KILL_ON_JOB_CLOSE`；
- Supervisor 只接收 ready 后才 execute；
- 父进程关闭 → Job 清理 Worker；
- 先只支持单 Worker、单任务。

退出条件：

- 真实 PID；
- 真实 Job；
- 启动/终止/重启；
- 输出/退出码正常；
- 不破坏 ConPTY。

### P3-11-01B：TaskExecutor 提取

新增：

- `src/core/task-executor.ts`

从 `AgentRuntime` 提取：

- Provider 调用；
- claim 文件写入；
- acceptance test；
- worktree commit；
- usage/checkpoint/phase 事件。

`AgentRuntime` 保留：

- Store；
- Budget；
- Review/Handoff；
- 与 Worker 的适配。

禁止：

- Worker 写 Store；
- Worker 选择其他 Provider；
- Worker 创建其他 Worker。

退出条件：

- 现有 `npm test` 全绿；
- 已有 DeepSeek/Qwen 真实并行不回归；
- Worker 模式可通过 feature flag 回退到 in-process。

### P3-11-02：进程级故障恢复

新增：

- Worker 退出检测；
- PID/Job 检查；
- 未提交 diff 快照；
- Supervisor 侧 checkpoint；
- Handoff；
- Qwen 重新调度；
- 其他 Provider 接管；
- 原 worktree 串行续接；
- 测试 + Final Reviewer + Integrator。

真实测试：

1. `Stop-Process` 杀 DeepSeek Worker；
2. 杀 Qwen Worker；
3. 心跳停止；
4. Worker 异常退出；
5. Codex 额度恢复后补。

禁止：

- HTTP timeout 冒充进程 kill；
- 同模型 retry 冒充跨模型；
- 双 Worker 同时写同一 worktree。

### P3-11-03：心跳与防重

Worker heartbeat：

```text
workerId / pid / runId / taskId / agentId / phase / provider / model / workspace / heartbeatAt / jobStatus
```

Supervisor：

- heartbeat timeout；
- PID dead；
- Job dead；
- Stalled vs Running（无 heartbeat 不误判）；
- 防重复启动（taskId/runToken/PID）；
- 防重复提交（commit id）；
- 文件 claim 锁。

### P3-11-04：Supervisor 运行中崩溃

真实流程：

1. 运行真实 Worker；
2. 强杀 Supervisor；
3. 重启；
4. 读取持久化 RunQueue/Run/Worker 元数据；
5. 检查 PID/Job；
6. 清理孤儿；
7. 读取 checkpoint；
8. 续接未完成任务；
9. 不重复 Completed/Fixer/commit；
10. 测试通过。

### P3-11-05：两小时 soak

独立测试工程、独立 baseDir、独立 worktree。

硬限制：

- maxRuns；
- maxCalls；
- maxCost；
- maxConcurrency；
- 2 小时。

采集：

- CPU/内存/进程数；
- 成功率/失败率；
- 自动恢复数；
- API 调用/Token/预算；
- 平均/最长响应时间；
- 开始/结束时间。

未跑满 2 小时 → `NOT_RUN`。

### P3-11-06：Windows 安全

逐步评估/实现：

- 低权限账户；
- 最小 ACL；
- Job Object；
- 进程权限；
- 网络限制；
- AppContainer；
- VM。

不直接修改本机安全配置；先做可行性/PoC。

### P3-11-07：Dashboard

新增真实字段：

- Worker PID；
- Worker 在线/离线；
- Job 状态；
- heartbeat；
- 当前任务/模型/阶段；
- 接管/恢复记录；
- CPU/内存；
- soak 统计。

## 4. 文件级影响

预计修改：

```text
src/core/types.ts                 WorkerRecord/Run worker fields
src/core/store.ts                 workers 持久化
src/core/agent-runtime.ts         提取 TaskExecutor + Worker adapter
src/core/orchestrator.ts          执行路径接入 Worker
src/core/orchestration-service.ts 生命周期/恢复
src/server.ts                     API
dashboard/*                       Worker 面板
src/core/worker/*                 新增
tools/WorkerHost/*                新增/复用 C# Job
tests/*                           Worker/进程/恢复/soak
scripts/*                         soak/fault
```

不修改：

- Qwen Commander 的规划/Review 角色；
- ReviewGate/Final Reviewer 规则；
- Budget 语义；
- ConPTY；
- 现有用户项目文件。

## 5. 验收门

每个阶段必须：

1. 相关测试；
2. `npm test`；
3. `dashboard:test`；
4. `visual:test`；
5. `restart:test`；
6. 报告；
7. Git diff 检查；
8. Key 扫描；
9. Git 提交。

最终状态：

- 真实 Windows PID/Job：REAL_PASS；
- Worker kill/恢复：REAL_PASS；
- Qwen Commander 不降级：测试；
- Supervisor 运行中崩溃：REAL_PASS；
- 2h soak：REAL_PASS 或 NOT_RUN；
- Codex/GPT：Blocked 直到可用。

## 6. 回滚与风险

- Feature flag `MDC_WORKER_MODE=inprocess|worker`；
- 每阶段保持 in-process fallback；
- Worker 协议失败可回退；
- 不一次性删除 AgentRuntime；
- 失败证据保留。

## 7. 需要确认

请确认是否按以下顺序实施：

1. 先 WorkerHost + 单 Worker 协议；
2. 再 TaskExecutor 提取与真实 DeepSeek/Qwen 并行；
3. 再做真实进程 kill/恢复；
4. 再做 Supervisor 运行中崩溃；
5. 最后 2h soak 与安全/Dashboard。

确认前不修改架构代码。
