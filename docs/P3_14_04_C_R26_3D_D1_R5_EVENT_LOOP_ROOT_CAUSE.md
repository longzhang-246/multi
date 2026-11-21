# P3-14-04-C-R26-3D-D1-R5 Event Loop 根因报告

## 基线

```text
branch = p3-14-04-c-r26-3d
HEAD = 0ee865e
main = db227ca
```

任务 A 已独立提交到 `p3-14-04-c-r26-3d-budget-fix`，HEAD `1d85f37`。

## 已确认

| 模式 | 结果 | service 测试 |
| --- | --- | --- |
| 默认并行 | 171/175 | FAIL（约 2101ms） |
| concurrency=2 | 172/175 | PASS |
| concurrency=4 | 172/175 | PASS |
| 串行 | 172/175 | PASS |

R4 的 3 个 budget 失败由任务 A 的 UTC/本地日期缺陷修复覆盖；本报告使用的是修复前基线证据。

## Event Loop

R3B 一次样本：

```text
headers = 741ms
Service.create = 3.64ms（含路由/readBody/client）
Event Loop Delay = 725.615ms
```

四舍五入到 725.615ms 的 P50/P95/P99/MAX 相同，说明很可能只有一个 histogram sample。  
该数字只能证明一次长延迟，不能作为分布统计。

本轮未执行：

- histogram count/min/mean/stddev；
- Event Loop Utilization 前后差值；
- CPU profile；
- trace-gc；
- trace-sync-io；
- 完整 Worker/PPID 进程树。

因此：

```text
具体阻塞函数 = UNKNOWN
具体竞争测试 = UNKNOWN
阻塞属于 CPU/GC/同步 IO/调度 = UNKNOWN
```

## 已能排除

- readBody：约 0.4ms；
- DeepSeek/Qwen/Reviewer 构造：均低于 0.1ms；
- Service.create：约 2–3ms（有样本）；
- Store append/save：毫秒级；
- 不是 AuditContext 或 Store 持久化单点。

## 并发结论

默认高并发失败，concurrency=2/4/串行通过，说明与测试进程并发资源竞争强相关。  
但没有稳定复现组合和具体阻塞 PID，不能把“降低并发”当作修复。

## 修复方向

1. 完整进程树 + PID/PPID 记录；
2. 正确 histogram 分布；
3. `--cpu-prof`、`--trace-gc`、`--trace-sync-io`；
4. Orchestrator + JobKeeper + ConPTY 组合复现；
5. 修复具体测试资源隔离；
6. 保持默认并行，不改阈值/不删测试。

## 状态

**ROOT_CAUSE_PARTIAL**

不进入 D2，不进入 R27，不合并 main，不进入 P3-14-05。
