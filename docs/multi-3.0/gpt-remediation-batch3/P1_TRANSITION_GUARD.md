# P1-01 受控状态迁移改造

日期：2026-12-02  
HEAD 基线：316f5cc（后续提交以 Git 为准）  
状态：**IN_PROGRESS，部分关键路径已受控**

## 新增

`src/core/multi3/state-machine.ts`

```ts
transitionRow(db, type, table, id, from, to, extraSet?, extraParams?)
```

行为：

1. `UPDATE table SET status=to ... WHERE id=? AND status=from`
2. `changes !== 1` → `STATE_CONFLICT`
3. 同一事务内 `recordObjectState`
4. 失败回滚

## 已接入

| 对象 | 入口 | 迁移 |
|---|---|---|
| Plan | `PlanService.approve` | PROPOSED→APPROVED |
| Plan | `PlanService.activate` | APPROVED→ACTIVE |
| Requirement | 变更批准 | FROZEN→SUPERSEDED |
| Delivery | `DeliveryService.accept` | PASSED→DELIVERED |

这些路径不再能无条件覆盖新状态；旧状态不匹配会回滚。

## 未接入

- Task 仍由 `writeTaskState` 条件更新；已接入 state_registry，但仍是独立实现。
- Run/Runtime 的 task_runs/runtime_runs 仍直接更新。
- Review 没有统一迁移。
- Requirement 冻结/创建仍直接 INSERT。
- 旧 API、自动恢复、迁移仍有直接状态写入。
- 全库 `state_registry` 与业务表未做一致性对账。

## 测试

```text
e2e：PASS
requirements：PASS
delivery：PASS
Multi3：43/43 PASS
旧回归：436/436 PASS
```

## 结论

```text
关键 Plan/Requirement/Delivery 路径：受控
六对象全面接管：未完成
P1-01：IN_PROGRESS
```
