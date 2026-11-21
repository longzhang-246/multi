# P3-10 验收矩阵

| 编号 | 验收项 | 状态 | 证据/限制 |
| --- | --- | --- | --- |
| A | 2 小时压力 | **NOT_RUN** | 没有实际跑满 2h |
| B | DeepSeek Agent 进程 kill | **BLOCKED** | Agent 在 Supervisor 内，无独立 PID |
| C | Qwen Agent 进程 kill | **BLOCKED** | 同上 |
| D | Provider 超时 | **REAL_PASS** | DeepSeek→Qwen、Qwen→DeepSeek |
| E | Agent 心跳停止 | **BLOCKED** | 无独立进程/心跳注入 |
| F | Supervisor 运行中 kill | **PARTIAL** | 空闲真实重启 + restart 12/12 |
| G | 预算自动暂停 | **TEST_PASS** | canStartNewRun + queue 测试 |
| H | Final Reviewer | **REAL_PASS** | DeepSeek final review，commit 0023dfc |
| I | Dashboard | **REAL_PASS** | 11/11 |
| J | 安全隔离 | **PARTIAL** | Suspended Launcher 真实；低权限/AppContainer/VM 未实现 |
| K | 单元测试 | **TEST_PASS** | 79/79 |
| L | Git | **PASS** | clean |

## 真实 Token

- 双模型并行 Final Review：6 calls，actual usage
- DeepSeek→Qwen：8 calls，3889 tokens
- Qwen→DeepSeek：6 calls，2673 tokens
- 80% context：5 calls，2268 tokens

费用：Provider 未返回 costUsd，unknown，不伪造。
