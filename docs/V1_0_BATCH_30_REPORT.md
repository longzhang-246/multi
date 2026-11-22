
# V1.0 BATCH-30：Create 2.2s 分段诊断

## 分段结果（MDC_PERF_DIAG=1，受控 CPU 负载）

Server 路由内：

| 阶段 | 耗时 |
| --- | --- |
| readBody | 0–1ms |
| client 构造 | 0–1ms |
| OrchestrationService.create | 2–3ms |
| 写 202 响应 | 2–3ms |
| 客户端收到 headers/body | 752ms（6 个 CPU burner） |

默认并行失败时客户端总耗时约 2.2s，而历史同一请求 server service 为 3ms。

## 根因

**不是生产 create 路径阻塞。**

- readBody、client 构造、Service.create、response 写回均在毫秒级；
- 客户端 fetch 在测试进程 CPU 饥饿时长时间得不到调度；
- 默认 11 个测试 worker + 大量 OS Worker/JobKeeper/ConPTY 子进程造成测试进程资源竞争；
- 因此 1.5s 阈值测到的是测试客户端调度延迟，而不是 create 实现耗时。

## 已确认/未修复

- JobKeeper close 与 Worker terminate 已分别修复（BATCH-28/29）。
- 未实施测试资源隔离（全局 OS-heavy 锁）；本轮只完成根因证明。
- R26 仍不能关闭，5 轮全通过未达成。

## 证据

- `docs/evidence/v1-batch30-perf.txt`
- `docs/evidence/v1-batch30-service-load.txt`

## 建议修复

为会启动真实 OS Worker/JobKeeper/ConPTY 的测试文件增加共享资源锁（仅隔离重型子进程测试，不降低 Node test runner 并发），再跑 5 轮默认并行。该修复属于测试隔离，不改生产 create。
