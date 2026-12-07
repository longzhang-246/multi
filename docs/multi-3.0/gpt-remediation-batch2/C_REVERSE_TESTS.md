# C 组：反向测试与集成门禁

日期：2026-12-02  
状态：**部分通过，P1-01 未接管**

## 已通过

| 测试 | 结果 |
|---|---|
| `p0-gates.test.ts`：未批准 Plan 拒绝 | PASS |
| `p0-gates.test.ts`：无 task.execute 拒绝 | PASS |
| `p0-gates.test.ts`：权限撤销后 complete 拒绝 | PASS |
| `p0-gates.test.ts`：Direct PASSED 注册拒绝 | PASS |
| `exam-credentials.test.ts`：篡改/过期/撤销/绑定 | PASS |
| `state-machine.test.ts`：六对象合法/非法/并发版本 | PASS |
| `closeout-isolation.test.ts`：双项目数据隔离 | PASS |

## 未通过/未覆盖

- 六对象现有服务全部改走状态机：未完成。
- 旧 API 绕过：未清理。
- 未冻结需求进入 ACTIVE：现有 RequirementService 未使用状态机，不能证明拒绝。
- 未审批 Plan 进入 ACTIVE：DB 触发器有，但状态机未接管。
- Run 崩溃后的 Task/Run 一致性：未测。
- Review 拒绝后重跑：未做本批集成。
- Delivery 无真实文件：已有测试，但未接统一状态机。

## 真实数据库状态

`TEST_LOGS/multi3/*.log` 保存每个测试的 stdout/stderr；测试使用临时 SQLite 文件，不使用正式库。
