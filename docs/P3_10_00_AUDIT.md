# P3-10-00 基线与可靠性审计

审计时间：2026-11-21
实际基线：

```text
HEAD = 64aab3a
branch = main
worktree = clean
```

本次只读审计，未修改业务代码。

## 1. 环境

```text
DEEPSEEK_API_KEY = true
DASHSCOPE_API_KEY = true
OPENAI_API_KEY = false
Codex login = true
Codex quota = unknown
```

Supervisor：

```text
PID = 24432
URL = http://127.0.0.1:50848
```

ModelRegistry：

```text
DeepSeek Online quota ok
Qwen     Online quota ok
Codex    Online quota unknown
OpenAI   Blocked
```

## 2. P3-09 已完成

- SuspendedLauncher：CREATE_SUSPENDED → Assign Job → Resume；
- AgentHealthMonitor：PID/processAlive/ProcessCrashed/ProviderFailed；
- RunQueue + 预算闸门；
- Final Reviewer 真实通过；
- DeepSeek→Qwen、Qwen→DeepSeek timeout 接管真实通过；
- Dashboard 11/11；
- 79/79 单元测试。

## 3. 关键可靠性事实

### Agent 进程模型

`AgentRuntime` 在 Supervisor Node 进程内执行 DeepSeek/Qwen HTTP 调用。

当前 **没有独立 DeepSeek/Qwen Agent PID**：

- Agent 的 `run.pid` 通常为空；
- 终端的 PID 属于 Supervisor/PTY，不是 Agent；
- kill “DeepSeek Agent”只能 kill Supervisor，或只 kill Provider 网络请求（不是进程）。

因此：

- “单独终止 DeepSeek Agent 进程”当前 **无法按真实独立 PID 执行**；
- 不能把 Provider timeout 或 HTTP abort 冒充 Agent 进程 kill；
- 要真正支持独立 Agent 进程 kill，需要 Agent 子进程化，属于后续架构改造，不能在 P3-10 偷换概念。

### Supervisor

只有一个 Node Supervisor；Dashboard/Electron 关闭不影响。
Supervisor 重启可以真实测试，但会中断所有 in-process Agent。

### 心跳

AgentRuntime 有 run heartbeat 定时器，但没有独立进程 PID/Job 心跳。
HealthMonitor 对无 heartbeat 的长任务明确不判死机。

### 压力测试

P3-09 未运行 2 小时 soak；P3-10 必须实际运行，不能短测冒充。

## 4. 可执行的真实测试

- Provider 超时；
- 双向跨模型接管；
- Suspended Launcher 进程/Job；
- Final Reviewer；
- Dashboard；
- 预算闸门（测试预算环境）；
- Supervisor/Dashboard 关闭重开；
- 真实 API token/usage。

## 5. 必须标 Blocked/Not Run

- 2 小时真实 soak（除非实际跑满）；
- 独立 DeepSeek/Qwen Agent PID kill；
- 真实 Agent 心跳停止（需进程隔离）；
- Job alive/dead（当前 unknown）；
- 低权限/AppContainer/VM；
- Codex/GPT/三模型。

## 6. 结论

P3-10 可以验收 Provider timeout、双向接管、Suspended Launcher、Final Reviewer、预算闸门、Dashboard 和 Supervisor 关闭重开。

不能验收独立 Agent 进程 kill、2 小时 soak、OS 沙箱；必须标记 BLOCKED/NOT_RUN。
