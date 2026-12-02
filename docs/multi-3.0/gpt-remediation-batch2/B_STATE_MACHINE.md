# B 组：统一状态机接管

日期：2026-12-02  
状态：**IN_PROGRESS，未达到“全部接管”验收**

## 已有

`src/core/multi3/state-machine.ts`

- Requirement/Plan/Task/Run/Review/Delivery 六对象状态表
- 合法迁移矩阵
- `expectedVersion` 乐观锁
- 状态/审计同事务
- `state-machine.test.ts` PASS

## 未完成（关键）

| 对象 | 现有直接写入路径 | 是否接管 |
|---|---|---|
| Requirement | RequirementsService INSERT/UPDATE、change approve | 否 |
| Plan | PlanService propose/approve/activate UPDATE | 否 |
| Task | TaskScheduler UPDATE status、TaskStateMachine | 否 |
| Run | RuntimeExecutor/Worker 直接 UPDATE task_runs | 否 |
| Review | ReviewService 直接 INSERT/UPDATE | 否 |
| Delivery | DeliveryService 直接 UPDATE deliveries | 否 |

因此：

- `state_registry` 只是旁路状态表，不是权威状态。
- 现有表仍可绕过统一状态机。
- 旧 API 没有统一项目授权。
- 重启后没有对账修复。

## 结论

```text
状态机核心：有
六对象全面接管：未完成
P1-01：IN_PROGRESS
不能按本批验收标准通过
```
