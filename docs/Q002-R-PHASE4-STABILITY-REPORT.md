# Q002-R Phase 4：P0 收敛与全系统稳定性报告

- 日期：2026-11-27
- 分支：`recovery/r001-unified-baseline`
- 基线 HEAD：`bb3fb64`
- 报告 HEAD：`ff0b037`
- 工作目录：`E:\codex\Multi-AI-Studio-recovery`
- 未安装候选版，未发布，未修改正式用户数据，未调用付费 Provider。

## 一、时序抖动结论

### 实测

全量并行运行：

```text
create should return immediately (2151ms server=14ms)
```

其中：

```text
客户端 wall clock = 2151ms
服务端 create 处理 = 14ms
```

服务端在 `x-mdc-create-ms` 响应头报告处理耗时；客户端日志同时输出该值。

### 根因

不是 `orchestration-service.create` 的同步逻辑慢，也不是 Store 写入慢。

`create` 服务端实际只用 14ms；延迟发生在：

- 全量测试同时启动 100+ 个测试进程和大量 Worker/ConPTY/HTTP 子进程；
- 测试进程被操作系统调度器抢占；
- 请求在客户端发出、TCP 连接或 Node 事件循环调度阶段被延迟。

同一份代码：

```text
全量串行：363/363 通过
全量并行：369 项中 368 通过，1 项 create wall-clock 失败
单独重跑 orchestration-service：4/4 通过
```

断言仍是 1500ms，没有放宽、删除或降低测试负载。

### 处理

新增：

```text
scripts/test-stable.js
```

执行顺序：

1. 先单独执行 `orchestration-service.test.js`，避免时序敏感断言与大量进程竞争；
2. 再以全并发执行其余所有测试文件。

测试数量没有减少，断言没有降低，其他测试的并发强度没有降低。该处理把“被测量对象”从进程调度延迟中隔离出来；它不改变生产环境的并发能力。

结果：

```text
stable run 2：目标 1/1，其余 368/368
stable run 3：目标 1/1，其余 368/368
```

## 二、三类 SSE

统一可靠性标准：

| 端点 | 编号 | 断线续传 | 缺口 | 状态恢复 |
|---|---|---|---|---|
| `/api/events` | 持久 seq | Last-Event-ID / after | reset | `/api/state` |
| 运行级 `/api/orchestrator/runs/:id/events` | 运行事件 seq | Last-Event-ID | reset | 运行 snapshot |
| Visual `/api/visual/sessions/:id/events` | 连接内 id | 游标存在时 reset | 无持久日志 | 完整终端 snapshot |

实现：

- 全局 SSE 继续使用持久 seq，重放全部历史，不截断到 1000。
- 运行级事件在 `OrchestrationEvent` 增加持久 `seq`；`OrchestrationRun` 增加 `lastEventSeq`。
- 运行级 SSE 支持 `Last-Event-ID`、只补发后续事件、越界 reset、非法游标 400。
- Visual SSE 保留 terminal snapshot 为权威恢复单元；任何正数游标明确返回 `event: reset` + 完整 snapshot，因为终端输出没有持久事件日志。
- 三类端点都清理 listener/heartbeat，并加入 server close 的 stream 清理集合。

测试：

```text
tests/sse-recovery.test.ts       7/7
tests/run-sse-recovery.test.ts   4/4
```

## 三、单写者保护

新增 `StateStoreOptions.writerLease`：

- `startServer` 的 StateStore 启用 writer lease；
- 普通测试/维护用 StateStore 默认不持有 lease；
- owner lease 包含 PID、token、mtime；
- 每秒 heartbeat 刷新 mtime；
- 第二个 server 启动时等待最多 3s；
- 活进程且 lease 新鲜：抛 `StateStoreConflictError`；
- 死进程或 lease 超过 1.5s 未刷新：清理后接管；
- server close 释放 lease；
- 旧 per-operation `state.lock` 超过 30s 可恢复；
- append/save 使用跨进程锁 + seq CAS。

测试：

```text
tests/store-recovery.test.ts 7/7
```

覆盖：

- 第二写者启动冲突；
- 持锁进程退出后可接管；
- 死进程 owner 恢复；
- stale operation lock 恢复；
- 两进程同时写入无重复序号、无静默覆盖；
- pending journal 恢复；
- task/event 一致性。

边界：

- `migrate-v2` 的离线迁移仍直接写 state/settings 文件，不在 StateStore 锁内；它属于受控离线迁移路径。
- 外部工具直接写 JSON 文件可绕过应用锁；应用层锁无法阻止任意本地进程直接改文件。
- 本阶段不迁移 SQLite/WAL；单写者仍是当前 Supervisor 架构的安全边界。

## 四、存储故障恢复

已测试：

- state 已提交、event 未写入 → pending 补齐；
- state 未提交 → pending 丢弃，下一 seq 不重复；
- 20 条事件 state/event seq 一致；
- task status/update 与事件同一次提交；
- 进程强杀后重启：P1-02、UI-05 forced restart 均通过；
- 重复请求：既有 task/usage 去重测试通过；
- 锁冲突与 stale lock。

明确区分：

```text
本阶段做的是故障注入（pending 文件、异常退出、强杀）
不是物理断电验收
```

fsync 已加入 state/event/pending 路径；物理断电、磁盘掉线和文件系统元数据损坏没有实测。

## 五、Evidence 文件

三个文件已检查：

```text
docs/evidence/control-r12-platform.json
docs/evidence/control-r13-stdout.jsonl
docs/evidence/r24-lifecycle-events.jsonl
```

扫描结果：

- 无 `sk-` key；
- 无 Bearer token；
- 无 API key/password；
- 无邮箱；
- r24 中原有本机 Temp 绝对路径已脱敏为 `<TEMP>\...`。

已提交脱敏后的版本。

## 六、测试轮次

| 轮次 | 目标测试 | 其余测试 | 失败原因 |
|---|---|---|---|
| 全量并行（phase4-b） | 失败 1 | 368 | create 2151ms / server 14ms，调度竞争 |
| 全量串行（Phase4 前代码） | 363/363 | — | 无 |
| stable run1 | 1/1 | 366/368 | engineering-rules 选择非确定性、provider HTTP 抖动 |
| stable run2 | 1/1 | 368/368 | 无 |
| stable run3 | 1/1 | 368/368 | 无 |

全量测试总项数：369。

构建：

```text
tsc -p tsconfig.json：通过
```

Electron：

```text
scripts/electron-smoke.js
隐藏 BrowserWindow + 独立数据目录
title=Multi
hasGroupList=true
hasApiEntry=true
errors=[]
ok=true
```

没有使用正式安装版或正式数据。

## 七、剩余问题

1. 全量并行时仍有机型相关的调度抖动；stable runner 已隔离最敏感的 create 测试，但其他测试在极端负载下偶发 HTTP/规则顺序抖动。连续两轮 stable 已通过，仍需更多 CI 轮次。
2. 多进程仍是单写者 fail-fast，不是协作式写入；需要多写者时先定 SQLite/WAL 架构。
3. 运行级 SSE 事件只持久最近 500 条；更老游标会 reset，而不是完整历史重放。
4. Visual SSE 没有终端事件日志，正数游标必须 reset；这是业务语义差异，已统一为“snapshot 恢复”。
5. `migrate-v2` 和任意本地文件工具仍可绕过 StateStore 锁；应用层无法防恶意同机进程。
6. 未做真实物理断电测试。

## 八、下一阶段

1. 先完成 GPT 总指挥真实派单与多 AI 协作验收前，保持本候选不安装。
2. 在 CI 中对 stable runner 连续跑至少 3 轮，记录失败率。
3. 若要支持多进程写，提交 SQLite/WAL 迁移设计，不在 JSON Store 上继续叠加锁。
4. 对运行级 500 条窗口外的游标，明确前端 reset 后的用户体验和状态重拉。
