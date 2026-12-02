# CORE-06 统一状态机报告

日期：2026-12-02  
状态：**IN_PROGRESS**

## 已实现

文件：`src/core/multi3/state-machine.ts`  
表：`state_registry`

覆盖对象：

```text
Requirement
Plan
Task
Run
Review
Delivery
```

能力：

- 初始状态
- 合法迁移矩阵
- 非法迁移拒绝
- `expectedVersion` 乐观并发
- 状态与审计同事务
- 版本递增

测试：`tests/multi3/state-machine.test.ts` PASS。

验证：

```text
Requirement DRAFT→FROZEN
Plan DRAFT→PROPOSED→APPROVED→ACTIVE
Task PENDING→READY→RUNNING
Review PENDING→APPROVED
Delivery NOT_READY→VERIFYING→PASSED
非法跳转拒绝
旧版本号并发冲突拒绝
审计链通过
```

## 未完成

- 尚未接入 RequirementService/PlanService/TaskScheduler/ReviewService/DeliveryService 的现有写路径。
- 现有表状态仍可被其他服务直接修改，统一状态注册表可能不同步。
- 没有六对象状态一致性扫描/修复。
- 没有崩溃恢复后的统一状态对账。

## 结论

```text
机制：有
全系统统一：未完成
CORE-06：IN_PROGRESS
```
