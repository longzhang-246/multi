# F 组：集成测试

日期：2026-12-02  
状态：**部分完成**

| # | 场景 | 结果 |
|---|---|---|
| 1 | 未考试 Agent 注册 | PASS（PENDING/FAILED 可注册，PASSED 拒绝） |
| 2 | 合法考试 Agent 注册 | PASS（ExamService 签发凭证） |
| 3 | 无权限 Agent 接收开发任务 | PASS（p0-gates） |
| 4 | 有权限 Agent 接收开发任务 | PASS（ACTIVE Plan + task.execute） |
| 5 | Plan 未批准时创建任务 | PARTIAL：DB 允许 PROPOSED 下建任务，但 READY 不生成、claim 拒绝 |
| 6 | Plan 激活后执行任务 | PASS（tasks/worker/e2e） |
| 7 | Worker 执行期间撤销权限 | PASS（complete 拒绝） |
| 8 | 任务执行中状态冲突 | PARTIAL（版本/状态机单测，不是全链） |
| 9 | Run 崩溃后恢复 | PARTIAL（Lease 回收，自动起 Worker 无） |
| 10 | Review 拒绝后重新执行 | 未测 |
| 11 | Delivery 文件缺失 | PASS（已有 delivery 测试） |
| 12 | BOSS 正常签收 | PASS（e2e） |

## 结论

不是完整的 12 项集成验收；第 5/8/9/10 仍有缺口。
