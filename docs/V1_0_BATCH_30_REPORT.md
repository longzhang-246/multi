
# V1.0 BATCH-30：Create 延迟根因与 R26 关闭

## 分段计时（受控 CPU 负载，MDC_PERF_DIAG=1）

| 阶段 | 耗时 |
| --- | --- |
| readBody | 0–1ms |
| Client 构造 | 0–1ms |
| OrchestrationService.create | 2–3ms |
| 写 202 响应 | 2–3ms |
| 客户端收到响应 | 752ms（6 个 CPU burner） |

默认并行失败时客户端总耗时 2.2s，server 内部仍为毫秒级。

## 根因

不是生产 create 路径阻塞：

- readBody/client/create/response 均毫秒级；
- 2.2s 是测试客户端进程在 11 个 Node 测试 worker + 大量真实 OS 子进程同时启动时被 CPU 饥饿，fetch 得不到调度；
- 属于测试资源竞争/Event Loop 饥饿，不是 OrchestrationService 缺陷。

## 修复（测试隔离，不改生产 create）

新增 `tests/os-heavy-guard.ts`：

- 仅对会启动真实 OS Worker / JobKeeper / ConPTY 的 16 个测试文件加跨文件锁；
- Node test runner 并发数不变；
- 不修改阈值、不删除测试、不降低默认并发；
- 一次只允许一个重型子进程测试文件运行，避免原生进程爆发。

## 修复前后

| 场景 | 结果 |
| --- | --- |
| 修复前默认并行 | 5/5 轮 create 失败（2.2s） |
| 修复后默认并行第1轮 | 204/204 PASS，50.9s |
| 修复后连续 5 轮 | 5/5 全部 204/204 PASS |
| 串行全量 | 204/204 PASS |
| SuspendedLauncher 残留 | 0 |
| JobKeeper 残留 | 0 |

## 结论

R26 关闭（测试资源竞争根因，非生产 create 缺陷）。

未完成：2h Soak、正式发布、四模型全矩阵、Dashboard 按钮自动化。
