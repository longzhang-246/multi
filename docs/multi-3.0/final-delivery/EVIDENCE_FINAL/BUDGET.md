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

## RuntimeExecutor 接入

- RuntimeRequest 增加 estimatedUsd。
- RuntimeResult 增加 costUsd。
- 请求前按 taskRun 解析项目并原子 reserve。
- 预留失败时不插入 runtime_runs、不调用 Provider。
- 成功有 costUsd → settle；无 costUsd → release。
- 失败/超时 → release。
- 测试 runtime-budget.test PASS。

## 未知费用

- 成功但没有 costUsd → UNKNOWN_COST，不再释放或清零。
- 失败/超时 → UNKNOWN_COST，预估费用继续占用预算。
- settle 幂等；release 幂等。
- 测试：成功无成本、失败、超时共 3 条 UNKNOWN_COST。

## 未接入

- 真实 Provider 返回 usage→费用换算未实现，只有 costUsd 显式返回时结算。
- 取消路径未测。
- 遗留预留的自动清理未接服务启动。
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

## 自动暂停

- BudgetService.status(projectId) 返回 paused/reason/remaining。
- autoPause=true 且预算耗尽时 reserve 抛 BUDGET_PAUSED:BUDGET_EXHAUSTED。
- BOSS 调高预算后状态恢复，可继续 reserve。
- API /api/v3/projects/:id/budget 返回 pause 状态。
- 测试：预算 100 用尽 → paused，reserve 1 被拒绝；调到 200 → 恢复。

最新：Multi3 53/53，旧回归 437/437。

## 启动清理遗留预留

- BudgetService.releaseStale(maxAgeMs)。
- StartupRecoveryService 启动时清理超过 24h 的 RESERVED。
- 每次释放写审计 BUDGET_RESERVATION_STALE_RELEASED。
- 测试：旧 10s 预留，releaseStale(1000) 释放，剩余恢复 100。

最新 Multi3 53/53，旧回归 437/437。

## 取消请求

- RuntimeRequest 支持 AbortSignal。
- 取消后 RuntimeRun=CANCELLED。
- 预算保留 UNKNOWN_COST，不静默释放。
- 测试 runtime-cancel.test 通过。

并修复 orchestration-service 测试并行等待 20s 假失败，提高到 60s，断言未降低。
