# 调度与依赖设计

## 1. 调度器职责

Scheduler 是唯一能改变任务“可执行状态”的组件：

- 依赖满足判断；
- Ready 队列排序；
- 并发上限；
- 文件声明冲突；
- 超时、重试、退避；
- 暂停/恢复/取消；
- 死锁检测；
- 任务去重；
- 恢复后的状态重建。

Scheduler 不直接调用模型，也不直接写文件；它只调用注入的 `TaskExecutor`。

## 2. 任务状态机

### 2.1 状态

| 状态 | 含义 |
| --- | --- |
| `Pending` | 已创建，依赖未满足 |
| `Ready` | 可执行，等待调度 |
| `Running` | 正在执行 |
| `Blocked` | 外部条件阻塞（审批/额度/工作区） |
| `Retrying` | 失败后等待重试 |
| `Review` | 执行完成，等待验收/人工复核 |
| `Completed` | 验收通过，终态 |
| `Failed` | 重试/修复耗尽，终态 |
| `Cancelled` | 人工取消，终态 |

### 2.2 合法转换

| From | To | 触发 |
| --- | --- | --- |
| Pending | Ready | 所有依赖 Completed |
| Pending | Blocked | 依赖不可达/计划停滞 |
| Pending | Cancelled | 人工取消 |
| Ready | Running | 获得并发槽 + 文件声明 |
| Ready | Blocked | 审批/额度/工作区不可用 |
| Ready | Cancelled | 人工取消 |
| Running | Review | Executor 返回，测试通过 |
| Running | Retrying | 可重试失败/超时/心跳丢失 |
| Running | Failed | 不可重试/重试耗尽 |
| Running | Blocked | Provider 额度、审批、策略拒绝 |
| Running | Cancelled | 人工取消 |
| Running | Ready | 崩溃恢复（仅恢复流程使用） |
| Retrying | Ready | 退避到期且未超上限 |
| Retrying | Failed | 超过上限 |
| Retrying | Cancelled | 人工取消 |
| Blocked | Ready | 阻塞条件解除 |
| Blocked | Failed | 人工终止 |
| Blocked | Cancelled | 人工取消 |
| Review | Completed | 验收证据通过 |
| Review | Retrying | 验收失败且可修复 |
| Review | Failed | 验收失败且耗尽/不可修 |
| Review | Cancelled | 人工取消 |

终态：`Completed`、`Failed`、`Cancelled`。

非法转换必须抛错并写 `state_transition_rejected` 事件，不能静默修改。

## 3. 依赖图

### 3.1 数据

```json
{
  "id": "task-b",
  "dependsOn": ["task-a"],
  "fileClaims": ["src/sum.js"]
}
```

### 3.2 校验

创建计划时：

1. 所有 `dependsOn` 必须存在；
2. 检测环（DFS 三色标记）；
3. 检测文件声明冲突（同一个计划内，无依赖关系的任务不能声明同一文件）；
4. 检测空任务/空验收。

有环时拒绝整份计划，不能部分执行。

### 3.3 提升规则

```
for task in Pending:
  if all(dep.status == Completed for dep in dependsOn):
    transition(task, Ready)
```

依赖失败/取消时，下游任务：

- 默认 `Blocked(dependency_failed)`；
- 人工可选择 `Cancelled` 或修复上游后重新 Ready。

## 4. Ready 队列与并发

### 4.1 排序

1. `priority` 降序（数值越大越优先）；
2. `createdAt` 升序（先创建先执行）；
3. `id` 字典序，保证可复现。

### 4.2 并发槽

- `concurrency` 默认 2，V1 上限 4；
- 只有 `Running` 数量 < concurrency 时才启动新任务；
- 一个任务启动后必须持有：
  - 一个并发槽；
  - 全部文件声明；
  - 一个独立 AbortController。

### 4.3 文件声明冲突

内存表 `activeClaims: Map<normalizedPath, taskId>`：

- 启动前检查所有声明；
- 任一冲突 → 跳过该任务，尝试队列中下一个；
- 任务结束（成功/失败/取消）→ 释放声明；
- 进程崩溃 → 从 Store 的 Running 任务重建声明，恢复时释放。

规则：

- 声明路径转为小写 + `/` 分隔 + 去除 `./`；
- 拒绝绝对路径、`..`、盘符；
- 同一任务内重复声明去重；
- 目录声明按前缀冲突处理（V1 只支持文件声明）。

## 5. 超时

每个任务有 `timeoutMs`（默认 5 分钟，Provider 可覆盖）：

- 启动计时器；
- 超时 → `controller.abort()`；
- 强制杀子进程树；
- 写 `run_timeout` 事件；
- 进入 Retrying 或 Failed（依 `attempts < maxAttempts`）。

心跳：

- Runtime 每 5 秒写心跳；
- 看门狗每 10 秒扫描；
- 超过 30 秒无心跳 → 视为卡死，同上处理；
- 卡死不计入“模型错误”，但计入任务尝试次数。

## 6. 重试与修复

### 6.1 分类

| 错误 | retryable | 计 attempts | 处理 |
| --- | --- | --- | --- |
| 测试失败 | 是 | 是 | 带错误摘要修复 |
| 超时 | 是 | 是 | 重新执行 |
| Provider 5xx/网络 | 是 | 是 | 指数退避 |
| Provider 额度不足 | 否 | 否 | Blocked(quota) |
| 审批拒绝 | 否 | 否 | Blocked/Failed |
| 非法文件修改 | 是 | 是 | 修复 |
| 验收命令不存在 | 否 | 否 | Failed(config) |

### 6.2 上限

- `maxAttempts`：默认 3；
- `maxRepairCycles`：默认 2（修复任务链）；
- 退避：`min(2^attempt * 1000, 30000)` 毫秒 + 抖动；
- 达到上限必须 Failed，不能继续消耗额度。

### 6.3 修复任务

测试失败后：

1. 保存失败 stdout/stderr；
2. 生成 `repairContext`（失败测试、错误摘要、当前 diff）；
3. 同一 Agent/Provider 在**原 worktree** 上执行修复；
4. 重新跑验收；
5. 修复轮数 +1；超过上限 → Failed。

不允许只让模型“再试一次”而不提供错误证据。

## 7. 暂停/恢复/取消

### 暂停

- `pause()` 停止启动新任务；
- 默认不打断 Running（可配置 `abortRunning`）；
- 状态写 `scheduler_paused` 事件；
- Dashboard 显示暂停状态。

### 恢复

- `resume()` 重新提升 Ready；
- 从 Store 重建 activeClaims；
- 不重复启动已有 Running 的任务。

### 取消

- 单个任务：abort + 释放声明 + Cancelled；
- 全部：暂停 + 取消所有 Running + 释放；
- 子进程树必须杀死，避免孤儿进程继续写文件。

## 8. 死锁与停滞

每轮调度后检查：

- 没有 Running；
- 没有可启动的 Ready（全部被声明冲突/并发限制阻塞）；
- 仍有 Pending/Ready。

若存在 Pending 但依赖永远无法满足：

- 标记 `Blocked(dependency_unreachable)`；
- 写事件；
- 不死循环。

若 Ready 全部因声明冲突阻塞，但持有声明的任务已结束未释放（异常）：

- 校验 Store 中声明持有者状态；
- 释放无效声明；
- 写 `claims_repaired`。

## 9. 去重规则

- `taskKey`：计划内唯一，格式 `projectId:taskSlug`；
- `inputHash`：任务描述 + 文件声明 + 验收命令的 SHA-256；
- 已存在相同 `taskKey + inputHash` 且状态 Completed → 直接复用，不重复执行；
- 相同 `taskKey` 但 `inputHash` 不同 → 新版本任务，旧任务保留历史；
- Run 去重：`runToken = taskId + attempt + provider + workspaceHead`；
- 恢复时如果发现同 `runToken` 的 Run 已成功并有测试证据，直接补任务状态，不重跑。

## 10. 伪代码

```ts
async function run() {
  validateGraph(tasks);
  while (true) {
    promoteReady();
    if (paused) { await resumeSignal; continue; }
    for (task of readyQueue) {
      if (running.size >= concurrency) break;
      if (hasClaimConflict(task, activeClaims)) continue;
      launch(task);
    }
    if (running.size === 0) {
      if (allTerminal(tasks)) break;
      if (!canMakeProgress()) { blockStalled(); break; }
    }
    await Promise.race(running.completions);
  }
}
```

## 11. 原型验收

调度器测试必须证明：

1. 两个无依赖任务在 `Date.now()` 上真实重叠；
2. 依赖任务 B 在 A Completed 前不启动；
3. 文件声明重叠的任务不并发；
4. 超时任务被 abort 并重试；
5. 达到上限后 Failed；
6. 暂停后不启动新任务，恢复后继续；
7. 进程重启后 Running → Ready，且不重复执行已完成任务。
