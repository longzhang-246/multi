# 反向测试结果

| # | 项 | 结果 | 证据 |
|---|---|---|---|
| 1 | 未批准 Plan 无法执行 | PASS | `tests/multi3/p0-gates.test.ts` |
| 2 | 无开发权限 Agent 无法执行 | PASS | `p0-gates.test.ts` |
| 3 | 伪造考试成绩无法获得权限 | FAIL（register 仍可传 PASSED） | `P0-02` 报告 |
| 4 | 旧 Fencing 写入拒绝 | PASS | `batch2-crash.test.ts` |
| 5 | 过期 Lease 自动恢复 | PARTIAL | `auto-recovery.test.ts`，不自动起 Worker |
| 6 | 两项目不能互访 | PARTIAL | `closeout-isolation.test.ts`；API/SSE/文件未测 |
| 7 | 未授权 Provider 不能付费调用 | BLOCKED | 未发起真实调用 |
| 8 | 冻结需求聊天不能直接改 | PASS | 服务层测试 |
| 9 | 未过独立审查不能交付 | PASS | 交付/审查测试 |
| 10 | 无真实文件不能交付成功 | PASS | 交付门禁测试 |
| 11 | 任务完成不等于项目完成 | PASS | `deliveryReady` |
| 12 | BOSS 未签收不能正式签收 | PASS | 交付签收测试 |
