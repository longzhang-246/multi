# P3-14-04-C-R26-3D-D1-R6 根因报告

## 基线

```text
branch = p3-14-04-c-r26-3d-d1-r6
HEAD = 290d54b（merge budget fix 后）
main = db227ca
```

预算修复分支 `1d85f37` 已通过 `--no-ff` 合入，原分支保留。

## 默认测试三次

| 次 | 通过 | 失败 | 失败项 |
| --- | --- | --- | --- |
| 01 | 177 | 0 | — |
| 02 | 176 | 1 | orchestration-service create 2081ms |
| 03 | 176 | 1 | orchestration-service create 2170ms |

预算修复后，3 个 budget 失败消失；默认测试只剩 Orchestrator create 超时。

证据：

- `docs/evidence/d1-r6-default-01.txt`
- `docs/evidence/d1-r6-default-02.txt`
- `docs/evidence/d1-r6-default-03.txt`

## 并发对照

```text
--test-concurrency=8
# tests 177
# pass 177
# fail 0
```

证据：`docs/evidence/d1-r6-concurrency-8.txt`

历史对照（预算修复前）：

- concurrency=2：service PASS
- concurrency=4：service PASS
- concurrency=1：service PASS
- 默认：service FAIL

## CPU Profile

使用：

```text
node --cpu-prof --cpu-prof-dir=docs/evidence/d1-r6-cpu --test dist/tests/
```

共生成 54 个 profile。运行在测试 37 后超时终止，未生成完整 177 项。

聚合 top hitCount：

```text
(idle)                         70455
spawnSync                     36512
project-log.acquire             2765
readFileUtf8                    1929
writeFileUtf8                    454
rename                           385
copyFile                         284
(garbage collector)              133
```

`spawnSync` 是最大的非 idle CPU 样本来源。

服务测试对应 profile 中：

```text
spawnSync 2525 samples
idle 1 sample
duration 5145ms
```

主要调用栈：

```text
spawnSync
→ execFileSync
→ git
→ setupProject
→ orchestration-service.test.js:13/16/37
```

以及：

```text
spawnSync
→ execFileSync
→ git
→ workspace.ts:19/40/46/49/61/183
→ createTaskWorktree
→ orchestrator scheduler
```

和：

```text
spawnSync
→ execFileSync
→ git
→ planner.ts:40/58/119
→ scan/plan
→ orchestrator.run
```

还有：

```text
spawnSync
→ execFileSync
→ codex provider health
→ startServer
```

## GC

`node --trace-gc --test dist/tests/` 完整日志：

```text
docs/evidence/d1-r6-gc.txt
```

观测到的 GC 暂停：

- Scavenge：约 0.1–0.7ms
- Mark-Compact：约 1–4ms
- 未发现 2 秒级 Full GC

## 同步 IO

`node --trace-sync-io --test dist/tests/`：

- 原始约 103MB，压缩为 `docs/evidence/d1-r6-sync-io.zip`（约 1.1MB）
- 大量堆栈集中在 `execFileSync` / `fs` / `project-log.acquire`
- 不能仅凭 trace 数量断言单次 create 的 2 秒来自哪一个调用

## 根因判断

**ROOT_CAUSE_PARTIAL**

已确认：

1. 预算修复后默认仍失败，且仅剩 create 超时；
2. 默认 3 次中 1 次通过、2 次失败；
3. concurrency=8 通过；
4. CPU profile 的最大非 idle 热点是 `spawnSync`；
5. 高样本集中在测试 setup 的 git 命令、Orchestrator worktree 的 git 命令、planner 的 git 扫描；
6. GC 暂停为毫秒级，不是 2 秒根因；
7. 同步 IO trace 确认存在大量同步文件/子进程操作。

未确认：

- 具体哪个 PID 在 2 秒窗口内阻塞；
- 哪个最小测试组合可稳定复现；
- 服务测试 setup 的 git 调用发生在计时开始前，不能单独解释 create 计时；
- 其他并行 worker 的 spawnSync 与 service 进程等待的精确因果；
- 完整 Worker/JobKeeper/ConPTY 进程树；
- HTTP 两端完整时间线。

## 结论

最可能的机制是：默认高并发下多个 Node 测试 worker 同时执行大量同步 `git`/子进程操作，造成 CPU 与调度竞争，使 orchestration-service 的 HTTP 请求不能在 1.5s 内完成；并发 8 以下可避免饱和。

但缺少稳定最小复现组合和具体阻塞 PID，不能标为 ROOT_CAUSE_CONFIRMED，也不能据此直接修改生产代码。

## 下一步

1. 按测试文件/组合二分，锁定最小复现组合；
2. 采集进程树与 PID/PPID，关联 2 秒窗口；
3. 将测试 setup/观测中的同步 git 改为异步或隔离；
4. 保持默认并发，不通过降低并发掩盖；
5. 修复后再跑默认三次。

## Git

```text
branch = p3-14-04-c-r26-3d-d1-r6
HEAD = 290d54b
main = db227ca
```

不进入 D2，不进入 R27，不合并 main，不进入 P3-14-05。
