# P3-14-04-C-R26-3D-D1-R2 性能诊断报告

## 1. 基线

```text
branch = p3-14-04-c-r26-3d
HEAD = cd3886d
main = db227ca
```

串行 175/175；默认并行 174/175；单独 orchestration-service PASS。

## 2. 调用链

```text
POST /api/orchestrator/runs
→ server.ts 路由
  → readBody
  → DeepSeekPlanningClient/QwenCommander/Reviewer 构造
  → OrchestrationService.create
    → store.createOrchestrationRun
      → appendEvent
        → JSON.stringify + redactSecrets
        → fs.appendFileSync(events.jsonl)
        → save
          → JSON.stringify(state)
          → fs.writeFileSync(tmp)
          → fs.copyFileSync(bak)
          → fs.renameSync
      → emit event
    → setImmediate(execute)
  → HTTP 202
```

## 3. 埋点

仅在 `MDC_PERF_DIAG=1` 下启用：

- Service.create start / storeCreate / emit / setImmediate；
- appendEvent.stringify/redact/fileWrite/save；
- save.stringify/writeTmp/backupCopy/rename/total；
- HTTP 客户端 headers/json 总耗时。

诊断代码已全部回退，未提交。

## 4. 实测数据

### 单独运行（通过）

Service.create 总计：

```text
1.59ms
2.87ms
```

分项：

```text
appendEvent.stringify   0.006–0.009ms
appendEvent.redact      0.009–0.067ms
events.jsonl write      0.13–0.68ms
save.stringify          0.02–0.12ms
state tmp write         0.21–0.24ms
.bak copy               0.39ms
rename                  0.38–0.54ms
appendEvent.save        1.25–1.44ms
storeCreate             1.54–2.48ms
```

### 默认并行（通过的一次）

Service.create 总计：

```text
1.6–3.1ms
```

save/document 分项仍为毫秒级。

### 默认并行（失败的一次）

```text
[perf-http] {"headersMs":1680,"jsonDoneMs":1682}
Service.create marks: service.storeCreate deltaMs=2.45ms
service.setImmediate atMs=3.10ms
```

结论：

- HTTP 客户端等待 headers 1680ms；
- 进入 Service 后到 setImmediate 只有 3.1ms；
- 主要延迟发生在 **Service.create 之前/HTTP 响应路径**，不在 Store 持久化。

## 5. 未能测量的阶段

- readBody 耗时；
- DeepSeekPlanningClient/QwenCommander/Reviewer 构造耗时；
- HTTP 请求进入事件循环的时间；
- Event Loop 延迟 P50/P95/P99；
- CPU/RSS；
- Worker 数量；
- 失败的默认并行第三次 route 埋点（运行挂起，未输出 route 日志）。

这些项标记 UNKNOWN。

## 6. 根因判断

**ROOT_CAUSE_PARTIAL**

已证实：

1. 不是 Store append/save 的毫秒级操作直接造成 2.1–2.3s；
2. 失败样本中 Service.create 只耗时 3.1ms；
3. 延迟在 HTTP headers 返回前，即 Service 之前或 HTTP/测试进程调度路径；
4. 移除 `.bak` 复制不能解决，且并行仍可能挂起；
5. 默认并行下存在整体进程/Worker 竞争，不仅是 create 单点。

未证实：

- readBody 或 client 构造是否是 1.6s 延迟来源；
- Event Loop 是否被其他测试进程抢占；
- Worker 挂起与 create 的因果。

## 7. 生产修复方案（未实施）

若后续数据确认延迟发生在路由前置阶段：

1. testMode 或 scripted 模式不构造未使用的 AI client/reviewer；
2. 将 client 构造延迟到后台 execute，HTTP 仅创建 Run；
3. 保持 Store 同步持久化不变；
4. 不采用 fire-and-forget；
5. 增加创建路径的 Event Loop 监控。

若确认是测试进程竞争：

- 修复测试资源隔离，而不是改阈值、删测试或改串行；
- 仍需保持默认并行命令。

## 8. 数据安全

本轮未修改 Store 持久化语义，未删除 `.bak`，未改变 append/save 顺序；没有生产数据风险变更。

## 9. Git 状态

```text
branch = p3-14-04-c-r26-3d
HEAD = cd3886d
```

诊断代码已回退，工作区仅保留本报告与原始证据。

## 10. 状态

| 项目 | 状态 |
| --- | --- |
| 逐阶段埋点 | 完成（Service/Store/HTTP 客户端） |
| HTTP 前置阶段 | UNKNOWN |
| Event Loop 指标 | NOT_MEASURED |
| 根因 | **ROOT_CAUSE_PARTIAL** |
| 生产修复 | NOT_IMPLEMENTED |
| 默认并行 3 次 | FAIL |
| D1-R2 | PARTIAL |

不进入 D2，不进入 R27，不合并 main，不进入 P3-14-05。
