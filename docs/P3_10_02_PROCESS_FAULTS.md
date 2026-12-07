# P3-10-02 真实 Agent 进程故障报告

## 结论

**BLOCKED / ARCHITECTURE LIMITED**

当前 DeepSeek/Qwen Agent 不是独立 OS 进程：

- AgentRuntime 在 Supervisor Node 进程内执行；
- DeepSeek/Qwen 是 HTTP Provider 调用；
- `run.pid` 通常为空；
- 终端的 PID 是 Supervisor/ConPTY，不是 Agent；
- 单独 kill DeepSeek/Qwen Agent 只能 kill Supervisor，或 abort HTTP 请求，不是进程故障。

因此不能用 Provider timeout 冒充 Agent process kill。

## 已真实验证

- DeepSeek → Qwen timeout 接管；
- Qwen → DeepSeek timeout 接管；
- Suspended Launcher 普通子进程真实 Job 清理（不是 Agent 进程）；
- Final Reviewer 真实通过。

## 未完成

- 独立 Agent PID 的 kill；
- 真实心跳停止；
- 异常退出码恢复；
- 独立 Agent Job。

要支持这些，需要后续把 Agent 改为独立子进程（架构改造），不能在 P3-10 伪造。
