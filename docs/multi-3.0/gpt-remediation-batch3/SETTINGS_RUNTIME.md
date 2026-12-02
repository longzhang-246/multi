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

## 已生效的更多项

- timeoutMs：真实执行超时测试 1000ms PASS
- retries：第一次失败 READY，第二次最终 FAILED，正常任务 COMPLETED

## 未生效

- 超时：RuntimeExecutor 已从 Settings3 读取 timeoutMs。
- 重试：WorkerEngine 已读取 retries，只对 RUNTIME_TIMEOUT/PROVIDER_TRANSIENT 重试，失败 Run 保留。
- 上下文阈值：ContextManager 尚未接入。
- 预算：无统一预算预留/结算入口，未阻断 Provider 调用。
- 自动暂停：未接入预算状态。

## 结论

```text
并发设置：TESTED
预算/上下文：未接入；超时/重试已接入
不能宣称设置页全部生效
```

## OS Worker 超时终止

- spawnWorkerProcess 未显式传 timeout 时读取 settings3.timeoutMs。
- 超时使用 Windows `taskkill /T /F` 终止进程树，非 Windows 用 SIGKILL。
- 新增 runtimeMode 参数，真实 hang worker 可测试。
- 测试：500ms 父进程超时，实际 645ms 完成终止；Lease 恢复 READY；旧 Run 提交被拒绝。
- 测试日志：TEST_LOGS/wtimeout-m3-*.log。

最新 Multi3 48/48，旧回归 436/436。
