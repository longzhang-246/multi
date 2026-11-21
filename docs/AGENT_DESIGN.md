# Agent 设计

> 本文定义 Agent 的职责、生命周期、上下文、工作区、Provider 绑定、日志和交接规则。

## 1. Agent 不是“一个聊天角色”

在本系统中，Agent 是一个**可调度的执行工位**，至少包含：

- 角色（role）
- Provider + 模型
- 当前任务
- 独立工作区（Git worktree）
- 独立 Run / 日志 / 心跳
- 超时与取消句柄
- 文件声明集合
- 验收策略

同一个 Provider 可以创建多个 Agent 工位；一个 Agent 同一时刻最多执行一个任务。

## 2. 角色

| 角色 | 职责 | 是否直接改代码 | V1 |
| --- | --- | --- | --- |
| `orchestrator` | 需求理解、拆任务、依赖、分配、验收决策 | 否 | ✅ |
| `worker` | 在独立 worktree 修改代码 | 是 | ✅ |
| `tester` | 执行测试、收集证据、生成失败摘要 | 否（可写测试） | 设计 |
| `reviewer` | 检查 diff、验收标准、风险 | 否 | 设计 |
| `integrator` | 合并分支、全量回归 | 可写 integration 分支 | ✅ 原型 |

V1 原型先实现 `worker + integrator`，`reviewer` 用确定性验收规则代替（测试通过 + 文件存在），不伪装成“AI 审查”。

## 3. Agent 生命周期

```
idle
  → assigned          (绑定 task + workspace)
  → preparing         (创建 worktree、文件声明、写 run)
  → running           (Provider 执行，心跳)
  → testing           (独立 Test Runner)
  → reviewing         (确定性验收/可选 AI Reviewer)
  → completed
  → failed / cancelled / blocked
```

任何阶段异常 → `blocked` 或 `failed`，并写入 `runs`、`events`、`checkpoints`。

### 3.1 心跳

- 每 5 秒更新 `lastHeartbeatAt`；
- 调度器/看门狗 30 秒无心跳视为卡死；
- 卡死处理：取消 AbortController → 杀进程树 → 任务 `Retrying`；
- 达到重试上限 → `Failed`，等待人工。

### 3.2 取消

取消是协作式的：

1. 设置 `AbortController.abort()`；
2. Provider 停止读取/发送；
3. 杀掉子进程树（Windows `taskkill /T /F`）；
4. Test Runner 子进程同样终止；
5. 写入 checkpoint（`phase: cancelled`）；
6. 释放文件声明和 worktree 占用（worktree 保留供审计）。

## 4. 上下文设计

每个 Agent 只接收：

- 角色 system prompt；
- 项目约束（技术栈、目录、禁止事项）；
- 当前任务（目标、文件、验收命令、依赖产物摘要）；
- 相关文件的**受控片段**，不是整个仓库；
- 最近错误（修复轮）；
- 交接摘要（恢复时）。

禁止把完整聊天历史或所有 Agent 的输出直接塞入上下文。上下文预算见 `AGENT_DESIGN` 第 7 节。

### 4.1 Worker Prompt 契约

```
你是多 Agent 开发控制台中的 Worker。
目标：<task.title>
只允许修改这些文件：<fileClaims>
验收命令：<acceptance.command>
工作区：<workspacePath>
约束：
- 不要访问工作区之外的路径；
- 不要执行删除、格式化、关机、生产连接等危险命令；
- 不要修改验收测试来“通过”测试；
- 完成后用一句话总结改了什么；
- 是否完成由控制平面运行测试判断，不由你宣布。
```

### 4.2 输出契约

Provider 不返回“任务完成”布尔值作为验收依据。控制平面只采信：

- 文件是否真实变化；
- 验收命令退出码；
- 测试输出；
- diff 是否触及未声明文件。

Agent 的文本总结只作为人类可读说明。

## 5. 工作区与文件声明

### 5.1 每个 Agent 独立 worktree

- 基分支：`main`；
- 任务分支：`agent/<taskId>`；
- 路径：`workspaces/<projectId>/<taskId>`；
- Agent 不允许 cd 到其他 worktree；
- 合并由 Integrator 执行，Worker 不允许合并。

### 5.2 文件声明

任务创建时必须声明 `fileClaims`：

```json
{
  "fileClaims": ["src/greet.js", "tests/greet.test.js"]
}
```

调度器规则：

- 两个 Running 任务的声明集合不能有交集；
- 有交集时后一个任务保持 Ready，等待前一个完成；
- 声明路径必须是相对路径，规范化后仍位于 worktree 内；
- 未声明文件被修改 → 验收失败（可配置为 warning）。

这解决“两个 Agent 同时改同一个文件”的问题；worktree 隔离解决“互相覆盖工作区”的问题。

## 6. Provider 绑定

Agent 的 Provider 可配置：

```json
{
  "provider": "codex",
  "model": "default",
  "fallbackProvider": "deepseek"
}
```

V1 不做自动 fallback，避免不可控费用；只能由调度器在明确配置下切换。

Provider 能力差异：

| 能力 | Codex CLI | DeepSeek API | Scripted |
| --- | --- | --- | --- |
| 自主工具调用 | 内置 | 需适配 tool calling | 固定动作 |
| 流式 | JSONL 事件 | SSE / JSON | 无 |
| 沙箱 | `--sandbox workspace-write` | 需自建 | 控制平面 |
| 断点续跑 | session id / worktree | 需自建 | checkpoint |
| 当前可用 | 登录但额度耗尽 | 无 Key | ✅ |

## 7. 上下文预算与交接

### 7.1 预算估算

- 以字符数近似 token：`tokens ≈ chars / 3`（中文）或 `/ 4`（英文）；
- 默认单任务预算 60k tokens；
- 达到 80% 时：
  1. 写 checkpoint；
  2. 生成 handoff 摘要（目标、已完成、未完成、文件、测试失败摘要、下一步）；
  3. 结束当前 Run；
  4. 新建 Run，注入摘要继续。
- 不允许静默截断导致模型“忘记验收标准”。

### 7.2 Handoff 模板

见 `RECOVERY_DESIGN.md`；摘要必须写入 `Checkpoints.summary`，Dashboard 可查看。

## 8. 日志

每个 Run 写入：

- `runs/<runId>/agent.log`：Provider 结构化事件；
- `runs/<runId>/stdout.log` / `stderr.log`：子进程输出；
- `runs/<runId>/test-*.log`：验收输出；
- `data/events.jsonl`：全局事件；
- Dashboard SSE：实时事件。

日志中禁止写入 API Key、Authorization header、完整环境变量。

## 9. 防自激与预算

- 一个任务最多 `maxAttempts` 次（默认 3）；
- 一个修复链最多 `maxRepairCycles` 次（默认 2）；
- 每日 Provider 预算上限；
- 相同 `taskKey + inputHash` 的 Run 去重；
- 额度不足 → `Blocked(provider_quota)`，不消耗重试次数；
- 失败原因分类：`transient` / `provider_unavailable` / `test_failed` / `policy_denied`。

## 10. 当前原型 Agent

原型创建两个 Agent：

| Agent | 角色 | 任务 | 文件声明 | Provider |
| --- | --- | --- | --- | --- |
| Agent Alpha | worker | 实现 `greet()` | `src/greet.js` | scripted（明确标注） |
| Agent Beta | worker | 实现 `sum()` | `src/sum.js` | scripted（明确标注） |

两个任务无依赖，文件不重叠，可并行。scripted 只负责产生真实文件修改；测试由控制平面真实执行，不能把 scripted 称为 AI。
