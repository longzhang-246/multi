# P3-14-04-C-R20 Integrator 生产幂等与 Git 对账

## 已接入

- `integrate()` 在 Commit 前用 `projectId:plan.id` 原子 reserve；
- 重复请求返回 already integrated，不再 merge/test/commit；
- 测试失败释放 claim；
- Commit 后 `git rev-parse HEAD` 验证；
- HEAD 不一致返回 RECONCILIATION_REQUIRED 并 markBlocked；
- Commit 后写关键审计，再允许 Completed；
- claim 文件持久化，可在重启后读取；
- 新增 reserve/complete/release 幂等测试；
- 全量 152/152。

## 未完成

- 真实 Orchestrator 的并发 integrate 故障注入；
- Git Commit 前/后强制终止进程的真实测试；
- Git 成功但日志失败的生产注入；
- Supervisor 重启后的实际对账恢复；
- 真实文件内容三方对账（当前 HEAD + 审计 + 状态，文件内容未哈希）；
- GPT 独立审查未在本轮自动完成；
- Inbox/Outbox、Task/Heartbeat 通道。

## 状态

| 项目 | 状态 |
| --- | --- |
| Integrator 幂等 claim | REAL_PASS |
| Git HEAD 验证 | REAL_PASS |
| 重复集成防护 | TEST_PASS |
| 并发/进程强杀故障 | NOT_RUN |
| Git 成功+日志失败 | NOT_RUN |
| C-01 | PARTIAL |
| P3-14-04 | 否 |

不进入阶段 B/P3-14-05。
