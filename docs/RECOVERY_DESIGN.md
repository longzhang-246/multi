# 自动恢复设计

> 目标：程序重启、Agent 崩溃、测试中断、任务超时后，系统能恢复到可继续执行的状态，且**不重复执行、不重复计费、不丢证据**。

## 1. 故障分类

| 故障 | 现象 | 恢复策略 |
| --- | --- | --- |
| Control Plane 崩溃 | 所有 Run 停在 Running | 启动扫描 → 孤儿 Run 标记 crashed → 任务 Ready |
| Agent 子进程崩溃 | Provider 退出/无输出 | 杀进程树，按错误分类重试 |
| Agent 卡死 | 心跳超时 | abort + 杀进程树 + 重试 |
| 测试进程卡死 | Test Runner 超时 | 杀进程树，记录 timeout |
| 断电/蓝屏 | 状态文件可能最后一条未落盘 | 原子写 + WAL/rename；以最后完整状态为准 |
| worktree 损坏 | git 命令失败/目录丢失 | Blocked，保留现场，人工修复 |
| 合并冲突 | integration merge 失败 | 停止合并，任务 Review/Blocked |
| Provider 额度耗尽 | quota 错误 | Blocked，不重试，不扣 attempts |
| 重复恢复 | 两次启动同时扫描 | 文件锁 + 单实例锁 |

## 2. 检查点协议

### 2.1 写入时机

- 任务进入 Running；
- Provider 每完成一个阶段/工具调用；
- 测试开始/结束；
- 收到取消/超时；
- 每 30 秒心跳；
- 合并前/后。

### 2.2 内容

```json
{
  "id": "cp-...",
  "taskId": "t-...",
  "runId": "r-...",
  "phase": "provider_running",
  "gitHead": "abc123",
  "summary": "已实现 sum.js，等待测试",
  "data": {
    "providerSessionId": "...",
    "lastEventSeq": 42,
    "changedFiles": ["src/sum.js"],
    "contextChars": 12000
  },
  "createdAt": "..."
}
```

### 2.3 交接摘要

恢复时必须生成/复用：

```text
目标：<task>
已完成：<真实文件 + 测试结果>
未完成：<剩余>
当前工作区：<path/branch/HEAD>
失败证据：<测试命令/退出码/错误摘要>
下一步：<明确动作>
禁止：重复执行已完成步骤、修改未声明文件
```

摘要写入 `Checkpoints.summary`，并注入新 Run 的 prompt（或由确定性执行器读取）。

## 3. 心跳与租约

- Runtime 每 5 秒更新 `Runs.heartbeat_at`；
- 租约 `lease_until = now + 30s`；
- 看门狗每 10 秒检查：
  - `now > lease_until` 且状态 Running → 判定失联；
  - 检查 PID 是否存活且属于本应用；
  - 失联 → abort + 杀进程树 + 写 `run_heartbeat_lost`；
- 多实例：启动时获取 `data/console.lock`（独占文件锁），拿不到则退出，防止双写。

## 4. 启动恢复算法

```text
1. 获取单实例锁
2. 加载 state（JSON/SQLite）
3. 校验 schema 版本
4. 扫描 Runs.status in (starting, running, testing, reviewing)
5. 对每个 Run:
   a. 若 pid 存在且属于本应用，尝试连接/确认；否则视为孤儿
   b. 标记 crashed/timed_out
   c. 关闭日志
   d. 释放文件声明
6. 扫描 Tasks.status in (Running, Retrying, Review)
   a. 若已有“完成 + 测试通过”证据 → 补 Completed
   b. 否则 → Ready（retry/恢复），保留 attempts
7. 修复 activeClaims（只保留 Running 任务）
8. 校验 Workspaces 路径存在且是 git worktree
9. 写 recovery 事件 + 报告
10. 等待用户 resume 或自动继续（V1 默认不自动调用付费 API）
```

**V1 默认不自动重启付费调用**；恢复后进入 `paused`，由用户确认继续，避免崩溃循环烧额度。

## 5. 幂等与防重复

- `runToken = taskId + attempt + provider + workspaceHead`；
- 同一 `runToken` 只允许一个 Run；
- 恢复时若 Run 已 completed 且有 TestResults：
  - 不重新执行；
  - 直接补齐任务状态；
- 合并提交以 commit 存在为准；
- 测试输出 `output_digest` 相同 → 复用结果，不重复写。

## 6. 取消/超时的保存

收到取消：

1. 写 checkpoint `phase: cancelling`；
2. abort；
3. 杀进程树；
4. 写 `phase: cancelled`；
5. 释放声明；
6. 任务状态 Cancelled（人工取消）或 Retrying（超时）。

即使强杀，也要保留 worktree 供审计。

## 7. 状态文件损坏

- JSON：写入 `state.json.tmp` → fsync → rename；损坏时读取 `.bak`，仍失败则拒绝启动并保留文件；
- SQLite：WAL + `integrity_check`；损坏时备份并停止，不自动重建（避免丢证据）；
- 事件日志：允许截断最后半行，启动时丢弃不完整行并记录。

## 8. Windows 细节

- 子进程必须记录 PID + 启动时间，防 PID 复用误杀；
- 使用 `taskkill /PID <pid> /T /F` 杀进程树；
- Git worktree 路径不能超过长路径限制；
- 文件占用：删除/rename 失败时重试，仍失败则 Blocked；
- 应用退出时设置 `isQuitting`，不把正常退出误判为崩溃。

## 9. 恢复验收测试

1. 写入一个 `Running` 任务 + 孤儿 Run → 启动恢复后任务 `Ready`，Run `crashed`；
2. 已有 Completed + 通过的 TestResult → 恢复后仍 Completed，执行次数不增加；
3. 心跳超时 → abort 被调用；
4. 恢复后默认 paused，不自动调用 Provider；
5. 损坏 JSON → 使用 `.bak` 或明确失败，不静默清空。

## 10. 当前原型范围

- 实现：JSON 原子写、事件日志、启动恢复函数、心跳字段、取消/超时、重复执行保护；
- 未实现：Windows Job Object、SQLite WAL、系统级断电测试；
- 原型恢复测试使用模拟“进程崩溃”状态，不实际断机。
