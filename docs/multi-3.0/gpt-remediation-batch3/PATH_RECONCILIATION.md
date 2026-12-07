# 状态写入路径核销表（19 条）

日期：2026-12-02  
说明：原始 56 条扫描没有稳定编号，只有当时的文件/行/SQL。不能伪造 56 个原始编号。本表按当前实际命中 S1–S19 逐条分类，并解释 56→23→19 的差异。

## 数量关系

```text
56：早期宽泛扫描（含 INSERT、非六对象、状态机内部、重复命中）
23：六对象迁移改造后，宽泛扫描剩余
19：Review 改为 reviewer_assignments 受控生命周期后，剩余
```

这三个数字不是同一套“路径 ID”的累加，无法与不存在的原始编号一一对应；这是此前扫描没有编号造成的追溯缺陷。

## 逐条核销

| 当前号 | 文件:行 | 所属 | 分类 | 处理 | 测试 |
|---|---|---|---|---|---|
| S1 | agent-profiles.ts:27 | Agent Profile | 非六对象，正常状态 upsert | 保留，受考试凭证约束 | agent-profiles.test |
| S2 | agents.ts:36 | Agent | 非六对象，正常注册 upsert | 保留；PASSED 已禁止直接注册 | p0-gates |
| S3 | agents.ts:90 | Task.owner | 任务负责人变更 | 已改 CAS：仅 PENDING 且旧 owner 匹配才更新 | agents.test |
| S4 | chat.ts:87 | Chat Dispatch | 非六对象 | 保留；dispatch 状态机未统一 | chat-routes |
| S5 | chat.ts:96 | Chat Dispatch | 非六对象 | 保留；失败原因保留 | chat-routes |
| S6 | governance.ts:16 | Agent.exam_status | 非六对象，安全关键 | 保留；来源 ExamService | exam-credentials |
| S7 | handoff.ts:24 | Task.owner | 任务负责人变更 | 已改 CAS：Plan/旧 owner 匹配才更新 | phase3-core |
| S8 | operations.ts:56 | Defect | 非六对象 | 保留；独立缺陷状态 | operations |
| S9 | projects.ts:50 | Project meta | 非六对象 | 保留；项目状态，不是六对象 | batch2-projects |
| S10 | requirements.ts:81 | Change Request | 非六对象 | 保留；审批结果 | requirements |
| S11 | requirements.ts:92 | Change Request | 非六对象 | 保留；审批结果 | requirements |
| S12 | reservations.ts:55 | File Reservation | 非六对象 | 保留；锁释放 | reservations |
| S13 | reservations.ts:64 | File Reservation | 非六对象 | 保留；过期回收 | reservations |
| S14 | runtime.ts:54 | runtime_runs | 非六对象诊断记录 | 未接统一状态机，需后续治理 | 未完成 |
| S15 | runtime.ts:60 | runtime_runs | 非六对象诊断记录 | 未接统一状态机，需后续治理 | 未完成 |
| S16 | state-machine.ts:20 | 状态机 | 受控内部实现 | 白名单 table + 参数绑定 | state-machine |
| S17 | state-machine.ts:43 | state_registry | 状态机内部实现 | 保留 | state-consistency |
| S18 | state-machine.ts:82 | state_registry | 状态机内部实现 | 已改为复用 recordObjectState，带项目/历史 | state-machine/state-consistency |
| S19 | tasks.ts:130 | runtime_runs | 非六对象诊断记录 | 未接统一状态机 | 未完成 |

## 真正需要继续处理的

- S3/S7：已改 CAS，不再是无条件 UPDATE；仍不是 transitionRow 状态迁移。
- S14/S15/S19：runtime_runs 生命周期未统一。
- S18：已修复；UnifiedStateMachine.transition 复用 recordObjectState。

## 结论

```text
当前 18 条
六对象业务 status 的直接 UPDATE：除状态机内部外，未再发现
Task.owner / runtime_runs / state_registry 内部：仍需整改
当前扫描 18 条（S18 已修）；S1–S17/S19 未被删除，19 条核销表保留
不能宣称全部核销
```
