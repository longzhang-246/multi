# P1-01 最终逐条核销表（21 条当前命中）

日期：2026-12-02  
结论：**六对象 status 写入已全部受控；21 条命中均为非六对象、owner 字段、预算状态、历史创建或状态机自身**

## 分类结果

| 编号 | 位置 | 对象/写入 | 分类 | 结论 |
|---|---|---|---|---|
| P1 | agent-profiles.ts:26 | Agent Profile upsert | 非六对象 | 受考试凭证约束，保留 |
| P2 | agents.ts:36 | Agent 注册 upsert | 非六对象 | PASSED 已禁止直接注册，保留 |
| P3 | agents.ts:90 | Task.owner CAS | 非 status 字段 | 已加旧 owner/status 条件，受控 |
| P4 | budget.ts:52 | 预算 SETTLED | 非六对象 | 幂等结算 |
| P5 | budget.ts:57 | 预算 UNKNOWN_COST | 非六对象 | 未知费用保留 |
| P6 | budget.ts:69 | 预算 RELEASED | 非六对象 | 幂等释放 |
| P7 | chat.ts:87 | Dispatch COMPLETED | 非六对象 | 无静默换人，保留 |
| P8 | chat.ts:96 | Dispatch FAILED | 非六对象 | 保留失败原因 |
| P9 | governance.ts:16 | Agent exam_status | 非六对象 | 由 ExamService 签发 |
| P10 | handoff.ts:24 | Task.owner CAS | 非 status 字段 | 已加 Plan/旧 owner 条件 |
| P11 | operations.ts:56 | Defect status | 非六对象 | 独立缺陷状态 |
| P12 | projects.ts:50 | Project meta status | 非六对象 | 项目状态 |
| P13 | requirements.ts:81 | Change Request APPROVED | 非六对象 | 审批结果 |
| P14 | requirements.ts:92 | Change Request REJECTED | 非六对象 | 审批结果 |
| P15 | reservations.ts:55 | Reservation RELEASED | 非六对象 | 锁释放 |
| P16 | reservations.ts:64 | Reservation RELEASED | 非六对象 | 过期释放 |
| P17 | runtime.ts:65 | runtime_runs COMPLETED | 非六对象诊断记录 | 条件更新，未统一状态机 |
| P18 | runtime.ts:74 | runtime_runs FAILED | 非六对象诊断记录 | 条件更新，未统一状态机 |
| P19 | state-machine.ts:20 | transitionRow SQL | 状态机自身 | 白名单 + 参数绑定 |
| P20 | state-machine.ts:43 | state_registry upsert | 状态机自身 | 历史/项目绑定 |
| P21 | tasks.ts:136 | runtime_runs LEASE_EXPIRED | 非六对象诊断记录 | 条件更新，未统一状态机 |

## 六对象结论

| 对象 | 状态写入入口 | 结论 |
|---|---|---|
| Requirement | 冻结/变更/新版本 | 状态登记 + transitionRow/record |
| Plan | approve/activate | transitionRow |
| Task | READY/claim/complete/fail/pause/resume/recover | writeTaskState → transitionRow |
| Run | task_runs complete/fail/recover | transitionRow |
| Review | reviewer_assignments lifecycle | transitionRow |
| Delivery | verify/accept | transitionRow |

## 仍需后续处理的非六对象

- P17/P18/P21 runtime_runs 没有独立状态机服务。
- P3/P10 Task.owner 是 CAS，不是 transitionRow 状态迁移。
- P4/P5/P6 预算状态有幂等 CAS，但不属于六对象。

## 测试

```text
Multi3：53/53 PASS
旧系统：437/437 PASS
```

## 结论

```text
P1-01 六对象 status 接管：COMPLETED（范围内）
runtime_runs / Task.owner / 非六对象：不属于 P1-01 范围，继续作为后续治理项
```
