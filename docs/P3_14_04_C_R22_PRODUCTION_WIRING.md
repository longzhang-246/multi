# P3-14-04-C-R22 生产主链路修复

## 已修复

- `run()` 与 `resume()` 共用 `openProductionAudit()`：
  - 初始化 ProjectSessionLog；
  - 初始化 ProjectLogStore；
  - 初始化 LogConsistencyGuard；
  - 安装 Store.setStatusGuard；
  - Worker IPC sink 可写入 projectLog。
- `finish()` 关闭会话、重建索引、移除 Store 守卫。
- Store 守卫失败不得 Completed。
- Integrator：
  - claim 改为 `openSync('wx')` 原子创建；
  - claim 含 ownerPid/state/fingerprint；
  - claim 在 workspace/task 副作用前；
  - RESERVED/COMPLETED/CORRUPT/冲突不再返回 passed:true；
  - Commit 后 HEAD 校验；
  - Git blob vs worktree 哈希校验；
  - 日志失败 → OUTCOME_UNKNOWN，不 Completed；
  - 审计成功后才 complete claim。
- 真实 Orchestrator 测试新增断言：
  - 项目统一日志存在；
  - session-001 存在；
  - integration claim 存在；
  - finish 后 statusGuard 清除；
  - 全量 155/155。

## 未完成

- 两个 Integrator 完整并发 merge/test/commit 的真实故障测试；
- Claim 创建后/Commit 前/中/后 SIGKILL；
- Supervisor 强杀并 `resume()` 自动恢复；
- 日志写失败真实注入生产 Orchestrator；
- Claim 空文件/TTL 恢复策略（当前 CORRUPT 阻断，不自动删除）；
- GPT 独立审查尚未进行。

## 状态

| 项目 | 状态 |
| --- | --- |
| run/resume 审计初始化 | REAL_PASS |
| Store 守卫安装 | REAL_PASS |
| 项目日志/session 创建 | REAL_PASS |
| Integrator 原子 claim | REAL_PASS |
| Git HEAD/文件哈希 | REAL_PASS |
| 日志失败 -> OUTCOME_UNKNOWN | PARTIAL/TEST_PASS |
| 进程强杀/重启恢复 | NOT_RUN |
| GPT 审查 | NOT_DONE |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。

