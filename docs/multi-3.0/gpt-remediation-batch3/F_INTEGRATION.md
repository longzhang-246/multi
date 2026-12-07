# 第三批：集成测试

日期：2026-12-02  
状态：**部分完成**

| 场景 | 结果 |
|---|---|
| 未考试 Agent 注册 | PASS（PENDING 可建，PASSED 拒绝） |
| 合法考试 Agent 注册 | PASS（ExamService 凭证） |
| 无权限 Agent 接收开发任务 | PASS（p0-gates） |
| 有权限 Agent 接收开发任务 | PASS（active plan + task.execute） |
| Plan 未批准时创建任务 | PARTIAL：任务可 PENDING，但 READY 不生成、claim 拒绝 |
| Plan 激活后执行任务 | PASS（tasks/worker/e2e） |
| 执行中撤销权限 | PASS（complete 拒绝） |
| 状态冲突 | PARTIAL（状态机单测，不是全链） |
| Run 崩溃恢复 | PARTIAL（Lease 回收，无自动 Worker） |
| Review 拒绝后重跑 | 未测 |
| Delivery 文件缺失 | PASS（已有） |
| BOSS 正常签收 | PASS（e2e） |

## 结论

```text
考试 + 执行门禁：基本通过
状态机全链：未通过
```
