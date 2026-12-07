# Q002-R P0：SSE 事件恢复与存储一致性报告

- 日期：2026-11-27
- 分支：`recovery/r001-unified-baseline`
- 接手基线：`36796ca`
- 工作目录：`E:\codex\Multi-AI-Studio-recovery`
- 未安装候选版，未修改正式版，未修改正式用户数据，未调用真实付费 Provider。

## 一、Codex 原始修改核对

Codex 的两处修改以未跟踪文件保存，没有丢失：

```text
recovery/candidate/server.js
recovery/candidate/store.js
```

与恢复基线 `recovery/release-source/dist/src/...` 对比：

```text
server.js  +53 / -9   全局 /api/events 的 SSE 续传与缺口处理
store.js   +10 / -1   启动扫描事件日志最大 seq，恢复 lastEventSeq
```

确认：

- 未执行 reset、clean 或强制切换分支。
- 候选文件保留并纳入本轮提交。
- 原修改只在编译产物中，尚未进入 TypeScript 源码，也未测试。

## 二、本轮实装

### SSE `/api/events`

实装到 `src/server.ts`：

- 支持 `Last-Event-ID` 和 `?after=` 游标。
- 非法游标返回 400。
- 使用 `id: <seq>` 作为标准 SSE 事件编号。
- 历史补发不再限制 1000 条；从游标补发到当前 head。
- 校验补发是否连续；缺口、游标超前时返回 `event: reset`，要求客户端重新拉 `/api/state`。
- 实时事件在 replay 期间进入有界队列，`drain` 后继续发送。
- 断开时移除 stream、监听器和 heartbeat。
- server close 主动结束 SSE 连接。
- 修复脱敏正则误伤 `task-task-event` 这类包含 `sk-` 子串的合法任务 ID；API Key 仍会脱敏。

### Store

实装到 `src/core/store.ts`：

- 启动时扫描事件日志最大 `seq`，恢复 `state.lastEventSeq`，防止重启重复发号。
- `event.pending.json` 写前日志：状态快照已落盘、事件未落盘时，启动补齐事件。
- 状态未提交时，启动丢弃 pending，不重复序号。
- 状态快照 tmp + fsync + rename；事件追加 fsync。
- 跨进程 `state.lock` 文件锁，串行化 append/save。
- 旧 writer 的磁盘 seq 落后时，若磁盘 seq 已超过本地快照，抛出 `StateStoreConflictError`，禁止静默覆盖。
- task/status/project 等写路径只通过 appendEvent 提交，避免“先 save 再 append”的中间不一致窗口。

## 三、旧问题复现证据

使用基线 worktree（HEAD `36796ca`）运行：

```text
scripts/reproduce-q002-r-legacy.js
```

结果：

```text
总事件：1002
从 after=0 连接收到：1000
首条 seq：3
末条 seq：1002
带 Last-Event-ID: 1000 连接收到：3, 4
```

证明旧版本：

- 只返回最后 1000 条，历史被截断。
- 完全忽略 `Last-Event-ID`，从最旧可用事件重发。
- 没有事件 `id`。

证据：

```text
docs/evidence/q002-r-legacy-repro.json
docs/evidence/q002-r-legacy-repro.log
```

## 四、新测试结果

### SSE

```text
tests/sse-recovery.test.ts
7/7 通过
```

覆盖：

- 1205 条历史完整补发。
- Last-Event-ID 从 1200 继续只收 1201..1205。
- 已确认编号后不重发历史。
- 事件缺口返回 reset，带 snapshot/cursor。
- 请求编号大于 head 返回 reset。
- 非法 Last-Event-ID 返回 400。
- 重启后扫描最大编号，下一事件 seq=6。

### Store / 多进程 / 任务一致性

```text
tests/store-recovery.test.ts
5/5 通过
```

覆盖：

- 状态已提交、事件未提交 → pending 补齐。
- 状态未提交 → pending 丢弃，下一 seq 不重复。
- 20 条事件与 state.lastEventSeq 一致，无 pending 残留。
- task_created/task_status_changed/task_updated 与任务终态一致，重启后仍一致。
- 两个真实进程同时打开同一 Store：序号唯一且连续；至少一个进程显式冲突失败，没有静默覆盖。

### 构建

```text
tsc -p tsconfig.json
通过
```

### 全量回归

```text
363 tests
362 pass
1 fail
```

唯一失败：

```text
orchestration-service.test
"create should return immediately"（<1500ms）
```

单独重跑该文件：

```text
4/4 通过
```

判断为全量并发负载下的既有时间断言抖动，不是 Store/SSE 功能失败；未删除、未跳过该断言。

## 五、未解决边界

1. **多进程不是协作写入，而是单写者 fail-fast。**
   - 当前 Supervisor 架构是单写者。
   - 文件锁 + seq CAS 阻止第二个进程静默覆盖；第二个进程会得到 `StateStoreConflictError`。
   - 若未来要求多个进程同时写同一 Store，需要 SQLite/WAL 或中央存储，不能继续用 JSON 快照假装支持。

2. **断电测试是故障注入，不是物理断电。**
   - 已增加 fsync 和 pending journal，并用 pending/异常快照模拟中断。
   - 没有做真实拔电、磁盘掉线或文件系统元数据损坏实验。

3. **只有全局 `/api/events` 做了 seq 续传。**
   - 运行级 events 和 visual terminal SSE 仍是 snapshot + live；它们依赖 snapshot 恢复状态，没有事件序号。
   - 本轮没有改这两个端点的协议。

4. **全量测试仍有 1 个时序抖动。**
   - 不能标记“全绿”。
   - 需要后续把 `create <1500ms` 改为可观测的异步返回断言，或隔离该测试的负载。

5. 测试副作用文件：

```text
docs/evidence/control-r12-platform.json
docs/evidence/control-r13-stdout.jsonl
docs/evidence/r24-lifecycle-events.jsonl
```

由全量测试重写，未纳入本轮提交。

## 六、下一阶段指令

1. 在独立候选组装上重跑本轮 SSE/Store 测试，不安装正式版。
2. 对 `/api/events` 做真实 Electron/浏览器断线重连验收，处理 `event: reset` 后强制 `/api/state` 重同步。
3. 对运行级 SSE 和 visual SSE 分别决定是否引入序号，不要混同全局事件流。
4. 若产品确需多进程同时写，先定存储方案（SQLite WAL）再改，不在 JSON 上叠加更多锁。
5. 修复 `create should return immediately` 的测试负载敏感性，再确认完整回归。
