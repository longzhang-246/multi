# P3-14-04-C-R26-3D-D1-R4 Event Loop 与并发资源定位

## 1. 基线

```text
branch = p3-14-04-c-r26-3d
HEAD = 4ad03a8
main = db227ca
```

本轮未修改生产代码。

## 2. R3B 数据复核

R3B 的 Event Loop 结果：

```text
delayP50Ms = 725.615
delayP95Ms = 725.615
delayP99Ms = 725.615
delayMaxMs = 725.615
```

P50/P95/P99/MAX 完全相同，说明该窗口很可能只有 **一个有效 histogram sample**。  
因此 725.615ms 是一次长延迟/最大值，不足以称为稳定的 P50/P95 分布。R3B 对此的表述过度，本轮修正为：

```text
单次长延迟 = 725.615ms
分布统计 = UNKNOWN
```

本轮未重新运行 histogram.count/min/mean/stddev。

## 3. 并发对照实验

### 默认并行

```text
npm test
# tests 175
# pass 171
# fail 4
```

失败：

1. `budget-manager`：0 !== 2
2. `budget-manager`：0 !== 70
3. `budget-manager`：true !== false
4. `orchestration-service`：create should return immediately（约 2101ms）

证据：`docs/evidence/d1-r4-default.txt`

### 并发 2

```text
node --test --test-concurrency=2 dist/tests/
# tests 175
# pass 172
# fail 3
```

只剩 3 个 budget 失败；orchestration-service PASS。

证据：`docs/evidence/d1-r4-concurrency-2.txt`

### 并发 4

```text
node --test --test-concurrency=4 dist/tests/
# tests 175
# pass 172
# fail 3
```

只剩 3 个 budget 失败；orchestration-service PASS。

证据：`docs/evidence/d1-r4-concurrency-4.txt`

### 串行

```text
node --test --test-concurrency=1 dist/tests/
# tests 175
# pass 172
# fail 3
```

只剩 3 个 budget 失败；orchestration-service PASS。

证据：`docs/evidence/d1-r4-serial.txt`

## 4. 新发现的确定性缺陷：预算日期边界

3 个 budget 测试在串行下也稳定失败，与并发无关。

根因：

```text
BudgetGuard.todayKey() 使用本地日期：
  `${getFullYear()}-${getMonth()+1}-${getDate()}`

usage.createdAt 使用 nowIso() 的 UTC 日期：
  createdAt.slice(0, 10)
```

当前 Asia/Shanghai 已跨到次日，而 UTC 仍是前一日，导致当天 usage 被过滤为 0。

证据：

```text
0 !== 2
0 !== 70
true !== false
```

这是独立的真实缺陷，不能归因于 Event Loop 或 create 性能。  
本轮未修改，因为超出 D1 诊断范围。

## 5. 并发与 create 延迟

| 模式 | 并发 | service 测试 | create 延迟 |
| --- | --- | --- | --- |
| 默认 | 高（Node 默认） | FAIL | 约 2101ms |
| 限制 | 2 | PASS | <1500ms |
| 限制 | 4 | PASS | <1500ms |
| 串行 | 1 | PASS | <1500ms |

这组对照支持：

- create 超时与测试进程并发度相关；
- 降低并发后恢复；
- 但本轮未定位到具体阻塞函数，不能把“降低并发”作为生产修复。

## 6. Event Loop / CPU / GC

已确认：

- 单次 725ms Event Loop 长延迟；
- 路由、readBody、Client 构造、Service.create 合计仅 3.64ms；
- 并发 2/4 下 service 测试通过；
- 默认高并发下失败。

未完成：

- histogram.count/min/mean/stddev；
- `performance.eventLoopUtilization()` 前后差值；
- `--cpu-prof`；
- `--trace-gc`；
- `--trace-sync-io`；
- 测试 Worker/JobKeeper/ConPTY 的 PID/PPID 关系图；
- 725ms 窗口内具体哪个进程在执行什么。

这些项目标记 UNKNOWN。

## 7. 根因判断

**ROOT_CAUSE_PARTIAL**

已确认：

1. 不是 readBody、Client/Reviewer 构造、Store 持久化的单点耗时；
2. 默认并行 create 约 2.1s；
3. 并发 2/4/串行均通过 service 测试；
4. 存在一次 725ms Event Loop 长延迟；
5. 另有一个确定性的 UTC/本地日期预算缺陷。

未确认：

- Event Loop 长延迟的具体调用栈；
- 默认并发下哪个 Worker/子进程造成资源竞争；
- 725ms 与 2.1s 是否同一机制；
- CPU/GC/同步 I/O 的各自贡献。

## 8. 修复方案（未实施）

1. 先用 CPU profile + trace-gc + trace-sync-io 定位长任务；
2. 修复预算日期比较（UTC 与本地统一）；
3. 对测试资源做进程/端口/临时目录隔离；
4. 保持默认并行配置，不通过改串行掩盖；
5. 不在 create 路径引入 fire-and-forget；
6. 不改变 Store 持久化与 AuditContext。

## 9. 数据安全

未修改 Store、`.bak`、AuditContext、测试阈值或 `package.json`。

## 10. Git

```text
branch = p3-14-04-c-r26-3d
HEAD = 4ad03a8
```

## 11. 状态

| 项目 | 状态 |
| --- | --- |
| 并发 2/4 对照 | 完成 |
| 串行对照 | 完成 |
| Event Loop 分布 | UNKNOWN（单样本） |
| CPU/GC/Sync IO | NOT_RUN |
| 预算日期缺陷 | 已确认，未修复 |
| 根因 | **ROOT_CAUSE_PARTIAL** |
| 默认并行 3 次 | FAIL |
| D1-R4 | PARTIAL |

不进入 D2，不进入 R27，不合并 main，不进入 P3-14-05。
