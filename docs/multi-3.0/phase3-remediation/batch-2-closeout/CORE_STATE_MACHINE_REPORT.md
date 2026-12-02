# CORE-06 统一状态机报告

日期：2026-12-02  
状态：**NOT_STARTED**

## 已有

- Task 状态机（`state.ts`）：PENDING/READY/RUNNING/REVIEW/TESTING/COMPLETED/FAILED/BLOCKED/CANCELLED
- Plan 状态字段与审批触发器
- Requirement 冻结/变更
- Review/Delivery 有状态字段

## 未实现

- Requirement/Plan/Task/Run/Review/Delivery 六个对象的统一转换表
- 非法转换矩阵
- 并发乐观锁
- 状态与审计同事务的统一入口
- 上下游矛盾检查
- 重启后统一状态恢复

## 风险

现有各服务各自改状态，没有单一状态机；可能出现：

```text
Task COMPLETED 但 Run RUNNING
Review FAILED 但 Delivery DELIVERED
Plan 未批准但 Task RUNNING
```

本轮没有实现，标记 NOT_STARTED。

## 结论

```text
CORE-06：NOT_STARTED
不能宣称统一状态机完成
```
