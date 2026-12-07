# Q002-R Phase 5：存储安全收敛与真实协作验收报告

- 日期：2026-11-27
- 分支：`recovery/r001-unified-baseline`
- 阶段开始 HEAD：`00604c2`
- 阶段实现提交：`63ffe1a`
- 工作目录：`E:\codex\Multi-AI-Studio-recovery`
- 未安装、未发布、未修改正式用户数据。
- 真实付费 Provider：**BLOCKED，未授权，调用数 0**。

## 一、Writer Lease 安全

### 实现

- owner lease 文件增加 `token + fence`。
- 每次 `save()` / `appendEvent()` 在 `state.lock` 内校验：
  - PID 必须是当前进程；
  - token 必须是当前 lease；
  - fence 必须完全匹配。
- 校验失败立即：
  - 标记 `leaseLost=true`；
  - 停止 heartbeat；
  - 抛 `StateStoreConflictError`；
  - 拒绝任何 stale write。
- 旧 writer 恢复运行后不能继续提交，即使磁盘 seq 暂时没有前进。
- 新接管者递增 fence。
- heartbeat 1 秒刷新 mtime；活 writer 的 lease 保持新鲜。
- stale 窗口 1.5 秒，接管等待上限 3 秒。
- 同一 PID 的**不同 token** 不再自动采用；避免 PID 重用误认。
- `server.close()` 先停止全部运行中的 orchestration（等待 active run 完成收尾写入），再释放 lease。
- 如果 stop 超时，保留 lease，交给 stale-owner 恢复，而不是释放后允许晚到写入。

### 实测

```text
tests/store-recovery.test.ts 9/9
```

新增：

- fencing token：旧 writer 在接管后写入被拒绝；
- PID 重用：新鲜 foreign token 被拒绝，stale 后可接管；
- 第二 server 启动冲突；
- 持锁进程退出后可接管；
- stale owner/operation lock 恢复；
- 两进程并发写无重复 seq、无静默覆盖。

### 边界

`fsync` + lease 不能替代数据库事务；单写者仍是安全边界。

## 二、migrate-v2 写锁

### 实现

- `migrateStateV2` / `rollbackStateV2` 先通过 `StateStore(writerLease:true).load()` 获得 writer lease。
- 有活动 writer 时迁移立即失败，不修改 state。
- 迁移期间其他 server 无法取得 lease。
- 迁移备份排除临时文件：
  - `state.owner.json`
  - `state.lock`
  - `event.pending.json`
- 迁移完成后执行 `validateStateEvents`：
  - state version 2；
  - `lastEventSeq` 合法；
  - events.jsonl 每行可解析；
  - 事件 seq 合法；
  - 事件最大 seq 不得超前快照。
- 迁移失败沿用既有回滚；新增校验失败也进入回滚路径。
- 迁移结束/失败 finally 释放 lease。

### 实测

```text
tests/v2-migration.test.ts 6/6
```

新增：

- 活动 writer lease 存在时迁移拒绝；
- state 不变；
- 迁移+回滚仍通过；
- 三种失败注入仍恢复原字节。

### 边界

任意本地工具直接写 JSON 文件仍可绕过应用锁；迁移锁只约束使用 StateStore 的应用/迁移进程。恶意同机进程需要 OS 文件权限/隔离，不是 JSON 文件锁能解决的。

## 三、剩余 SSE 风险

### 运行级 500 条窗口

新增测试：

```text
events seq=101..600，lastEventSeq=600
Last-Event-ID: 1
```

返回：

```text
event: reset
cursor=600
snapshot.run.lastEventSeq=600
snapshot.run.events.length=500
```

证明超出保留窗口会 reset，不会把旧事件当实时数据。

### Visual

继续使用完整 terminal snapshot。正数游标明确 reset，不伪造终端事件重放。

测试：

```text
tests/run-sse-recovery.test.ts 5/5
```

## 四、质量门禁

执行：

```text
final-closure.test.ts
plan-validator.test.ts
log-consistency.test.ts
```

结果：

```text
23/23 通过
```

覆盖：

- P0/P1 未验证缺陷阻断 Run；
- 空测试/未注册用例不能通过；
- 依赖/跳过/浅层测试被拒绝；
- 关键测试失败不能标记完成；
- 日志 + Git + 文件对账；
- Git commit 不一致进入 RECONCILIATION_REQUIRED；
- 计划校验与自动补齐。

## 五、全量回归

当前测试数：372。

```text
stable run5：
isolated orchestration-service：1/1
其余并行：372/372
失败：0
```

```text
stable run6：
isolated orchestration-service：1/1
其余并行：372/372
失败：0
```

前一轮 stable run4 因 writer lease 释放顺序导致 `ui05-manual-execution` 晚到写入失败，已定位并修复：

```text
server.close 先 release lease，后 orchestrationService.stop
→ 晚到 pushEvent 写入失败
修复：先等待 stop 完成，再释放 lease；stop 超时则不释放
```

单测重跑该文件通过。

## 六、Electron 实际运行

```text
scripts/electron-smoke.js
Electron 隐藏 BrowserWindow
独立 profile/data
title=Multi
url=/group-chat.html
bodyLength=1088
hasGroupList=true
hasApiEntry=true
errors=[]
ok=true
```

## 七、真实 GPT/DeepSeek/Qwen/Codex

本阶段**没有**执行任何真实付费调用。

Preflight：

```text
docs/evidence/q002-r-real-provider-preflight.json
```

结果：

```text
OpenAI/GPT: env key absent; calls=0; BLOCKED
DeepSeek: env key absent; calls=0; BLOCKED
Qwen: env key absent; calls=0; BLOCKED
Codex: env key absent; calls=0; BLOCKED
authorization: none in this task
realCallsMade: 0
```

因此不能宣称“真实 GPT 总指挥派单/真实多 AI 协作”完成。本轮只完成其**存储/SSE/质量门禁前置条件**和可运行验证入口。

需要用户显式授权的下一步：

1. 指定允许使用的 Provider（GPT/DeepSeek/Qwen/Codex）。
2. 指定预算上限和单次调用上限。
3. 授权一次有界真实开发任务，例如：
   - 目标：实现一个最小可验收功能；
   - 允许修改的临时仓库；
   - 不允许修改正式安装版/正式数据；
   - 记录所有 prompts、usage、run/task/event/Git commit。

授权前，任何真实模型调用继续跳过并标记 BLOCKED。

## 八、未解决风险

1. 真实 GPT 总指挥派单/真实多 AI 协作：BLOCKED，无授权。
2. Codex 真实额度/调用：BLOCKED。
3. 全量测试 runner 仍将时序敏感文件隔离运行；原始全并行命令仍有调度抖动风险。
4. 多进程仍是单写者 fail-fast，不是协作式多写。
5. 外部本地工具直接写 JSON 可绕过 StateStore 锁。
6. 未做真实物理断电验收。
7. 运行级 SSE 只保留 500 条；更老游标 reset。
8. Visual SSE 无终端事件日志，只能 snapshot 恢复。

## 九、Git

本阶段提交见最终 Git 记录。工作区会保留测试运行产生的三个 evidence 文件修改，不作为本阶段产物提交。
