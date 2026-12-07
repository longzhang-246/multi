# P3-14-04-C-R25 多 Run 并发隔离与生命周期修复

## 已完成

- 同实例 reentrancy guard：`run()/resume()` 并发调用明确拒绝，不再共享审计字段串线。
- Store Guard 注册表：
  - `registerStatusGuard(orchestrationId, guard)`；
  - 按 `task.orchestrationId` 匹配；
  - 不同 Run 的 guard 可同时存在；
  - 注销只移除自己的 guard。
- Store 事件 Listener：
  - 过滤 `event.projectId`；
  - 过滤 task 的 `orchestrationId`；
  - 过滤 `event.runId`。
- ProjectSessionLog：
  - session ID 改为唯一 ID，避免并发 `session-001` 覆盖；
  - `seen` 改为写成功后再确认，避免写失败后永久丢事件。
- 生命周期：
  - open 回滚移除 listener/guard；
  - mkdir 失败关闭审计并释放 activeRun；
  - finish 幂等已有；
  - close 逐项容错。
- ProjectLogStore lock：
  - 写入 owner PID/createdAt；
  - 10s 后 owner 进程死亡可安全回收；
  - 活进程锁不回收。
- 测试运行串行化，消除新增并发测试与 JobKeeper/后台 Orchestrator 的进程竞争假失败。

## 测试

```text
npm test = 168/168
orchestrator-concurrency = 4/4
```

覆盖：

- 同实例并发 run 拒绝；
- 不同项目并发 Session 不污染；
- 同项目两个 Run 的 Session 按 runId 隔离；
- Guard 按 orchestrationId 隔离；
- 既有 lifecycle/claim/hash 测试继续通过。

## 未完成

- 真正 per-run AuditContext（当前通过禁止同实例并发实现隔离，而不是多 Context 并存）；
- Store WAL/事务；`appendEvent` 与 `save` 仍有内存/磁盘不一致窗口；
- Session index 并发写锁；
- ProjectLog lock 的真实 SIGKILL 恢复测试；
- append 失败后重试/fsync 测试；
- Index rebuild 失败注入；
- Resume 精确 Running/checkpoint/worktree 恢复；
- Claim/Commit/SIGKILL、Supervisor 重启自动恢复；
- 生产日志写入失败注入；
- GPT 独立审查。

## 状态

| 项目 | 状态 |
| --- | --- |
| 同实例并发防护 | REAL_PASS |
| Guard 按 Run 隔离 | TEST_PASS |
| 项目 Event 过滤 | TEST_PASS |
| Session 唯一/seen 修复 | TEST_PASS |
| 不同项目隔离 | REAL_PASS |
| 同项目双 Run 隔离 | REAL_PASS |
| Store 事务一致性 | PARTIAL |
| SIGKILL/重启恢复 | NOT_RUN |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入 P3-14-05。
