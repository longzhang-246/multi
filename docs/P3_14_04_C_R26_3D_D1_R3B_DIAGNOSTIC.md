# P3-14-04-C-R26-3D-D1-R3B HTTP 前置性能诊断

## 1. 基线

```text
branch = p3-14-04-c-r26-3d
HEAD = 5ae1c9b
main = db227ca
```

诊断代码未提交；本报告提交后仅保留文档与证据。

## 2. 实际源码调用位置

| 环节 | 位置 |
| --- | --- |
| HTTP Server 创建 | `src/server.ts:232` |
| request 回调入口 | `src/server.ts:232` |
| URL/路由解析 | `src/server.ts:233` |
| `/api/orchestrator/runs` 路由 | `src/server.ts:364` |
| `readBody` | `src/server.ts:374` |
| DeepSeek client | `src/server.ts:380` |
| QwenCommander | `src/server.ts:381` |
| DeepSeekReviewer | `src/server.ts:382` |
| Codex/planner/reviewer | `src/server.ts:383-390` |
| `orchestrationService.create` | `src/server.ts:414` |
| HTTP 202 | `src/server.ts:435` |

## 3. 埋点方式

独立模块 `src/core/perf-diagnostics.ts`：

- `process.hrtime.bigint()` 等价的 `performance.now()`；
- `MDC_PERF_DIAG=1` 才启用；
- 每个请求 `x-mdc-perf-id` correlationId；
- 内存缓冲，响应 finish 时输出一条 JSON；
- 不记录密钥或用户内容；
- 不改变执行顺序。

埋点阶段：

```text
request.received
request.routeMatched
readBody.start/end
client.deepseek.start/end
client.qwen.start/end
client.reviewer.start/end
service.create.start/end
response finish -> perfFinish
```

测试端增加：

```text
fetch 前 event loop monitorEventLoopDelay(10ms)
fetch 后 process.cpuUsage / memoryUsage
```

## 4. 单独运行原始数据

```text
[perf] totalMs=3.64
request.received      0.017
request.routeMatched  0.043
readBody.start        0.098
readBody.end          0.505   (0.407ms)
client.deepseek.start 0.521
client.deepseek.end   0.559   (0.038ms)
client.qwen.start     0.562
client.qwen.end       0.564   (0.002ms)
client.reviewer.start 0.568
client.reviewer.end   0.625   (0.057ms)
service.create.start  0.630
service.create.end    2.874   (2.244ms)
```

HTTP：

```text
headersMs = 741
```

Event Loop / 资源：

```text
delayP50Ms  = 725.615
delayP95Ms  = 725.615
delayP99Ms  = 725.615
delayMaxMs  = 725.615
cpuUserMs   = 63
cpuSystemMs = 110
rssMb       = 58.4
heapUsedMb  = 11.9
pid         = 32100
```

专项结果：PASS。

## 5. 关键发现

1. request 回调进入后，路由、readBody、client 构造、Service.create 合计仅 **3.64ms**。
2. 客户端 fetch 到 headers 却耗时 **741ms**。
3. 同一时间窗 Event Loop Delay 为 **725.615ms**。
4. 因此 741ms 主要不是 readBody、Client 构造、Reviewer 构造或 Store 持久化，而是 **Event Loop 阻塞/进程调度**。
5. 单独运行时也存在约 725ms 的 Event Loop 延迟；默认并行下该延迟进一步放大。
6. 并行开启诊断时，完整测试在早期 Worker 测试处挂起，未运行到 orchestration-service，未取得该次 HTTP 时间线。

## 6. 默认并行结果

诊断关闭（历史原始输出）：

```text
# tests 175
# pass 174
# fail 1
```

失败：

```text
create should return immediately
```

默认并行诊断开启：运行挂起，最后完成到 R10 Worker 测试，未进入 orchestration-service。  
因此并行样本标记 UNKNOWN，不伪造数据。

## 7. 根因判断

**ROOT_CAUSE_PARTIAL**

已确认：

- 路由内部阶段为毫秒级；
- readBody 约 0.4ms；
- Client/Reviewer 构造约 0.1ms 总计；
- Service.create 约 2.2ms；
- 主要等待与 Event Loop Delay 高度一致；
- 不是 Store 持久化单点，也不是 Client 构造。

未确认：

- 725ms Event Loop 阻塞的具体来源；
- 是否来自 Node 测试进程的同步 CPU 任务、GC、文件/进程资源竞争；
- 并行挂起与 create 延迟是否同一根因；
- Worker 数量、JobKeeper 数量、共享文件/端口竞争数据。

## 8. 可执行修复方向（未实施）

1. 找出 Event Loop 长任务：使用 `--cpu-prof` / Async Hooks 在生产代码外定位；
2. 检查测试进程是否因同步 Worker/文件/进程操作阻塞；
3. 修复测试资源隔离，而非改阈值或串行；
4. 不在 create 路径引入 fire-and-forget；
5. 保持 Store 同步持久化、`.bak` 和原子 rename；
6. 不改变 AuditContext。

## 9. 数据安全

未修改 Store 持久化、`.bak`、append/save 顺序或 AuditContext。诊断代码已完整回退。

## 10. Git

```text
branch = p3-14-04-c-r26-3d
HEAD = 5ae1c9b
```

诊断代码回退后 `npm run build` PASS。

## 11. 状态

| 项目 | 状态 |
| --- | --- |
| 路由/readBody/Client/Service 分段 | 已测 |
| Event Loop 指标 | 已测（单次） |
| 并行 HTTP 时间线 | UNKNOWN（挂起） |
| 根因 | **ROOT_CAUSE_PARTIAL** |
| 默认并行 3 次 | FAIL |
| D1-R3B | PARTIAL |

不进入 D2，不进入 R27，不合并 main，不进入 P3-14-05。
