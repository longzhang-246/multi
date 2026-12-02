# 预算预留与结算服务

日期：2026-12-02  
状态：**服务已实现并双进程测试；尚未接入真实 Provider 调用入口**

## 代码

- `src/core/multi3/budget.ts`
- `budget_reservations` 表

## 流程

```text
reserve(projectId, idempotencyKey, estimatedUsd)
→ 读取 settings3 全局/项目预算
→ 汇总 RESERVED + SETTLED
→ 原子事务检查
→ 插入 RESERVED
→ settle(actualUsd) / release()
```

## 反超支

两个独立 OS 进程同时申请 60，全局预算 100：

```text
一进程成功
另一进程 GLOBAL_BUDGET_EXCEEDED
数据库只有 1 条 RESERVED
```

同一 idempotencyKey 重复 reserve 返回同一 reservation，不重复占用。

## 已区分

- estimated_usd：预留估算
- actual_usd：结算实际
- status：RESERVED / SETTLED / RELEASED

没有把估算费用写成实际账单。

## 未接入

- Provider 请求前尚未调用 BudgetService.reserve。
- Provider 返回 usage 后尚未 settle。
- 超时/失败/取消尚未 release。
- 自动暂停未读预算。
- BOSS 调整预算后恢复未接。
- UI 未显示预留/结算。

## 测试

```text
budget.test.ts PASS
双进程竞争：codes [0,1]
Multi3：50/50 PASS
旧回归：436/436 PASS
```
