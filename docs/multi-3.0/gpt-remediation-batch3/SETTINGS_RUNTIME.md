# 设置运行机制接入：并发上限

日期：2026-12-02  
状态：**并发已生效；预算/超时/重试/上下文仍未全部接入**

## 代码

`src/core/multi3/tasks.ts`

`TaskScheduler.claim()` 读取：

```text
runtime_settings.maxConcurrency
```

在 claim 事务内统计：

```text
plan_tasks.status = RUNNING 的数量
```

达到上限抛：

```text
CONCURRENCY_LIMIT:<limit>
```

## 反向测试

`tests/multi3/settings-runtime.test.ts`

设置：

```text
maxConcurrency = 3
```

创建 10 个 READY 任务：

```text
前 3 个 claim 成功
第 4 个 → CONCURRENCY_LIMIT:3
完成第 1 个后，第 4 个可 claim
RUNNING 始终不超过 3
```

## 已生效

- 最大并发
- 配置修改后下一次 claim 立即读取新值

## 未生效

- 超时：Worker/RuntimeExecutor 尚未从设置读取。
- 重试：RuntimeExecutor/Worker 尚未从设置读取。
- 上下文阈值：ContextManager 尚未接入。
- 预算：无统一预算预留/结算入口，未阻断 Provider 调用。
- 自动暂停：未接入预算状态。

## 结论

```text
并发设置：TESTED
预算/超时/重试/上下文：未接入
不能宣称设置页全部生效
```
