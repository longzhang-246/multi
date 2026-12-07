# P3-10 真实运行可靠性验收：最终报告

## 结论

P3-10 **没有全部通过**。

真实完成：

- 全量测试 79/79；
- Dashboard 11/11；
- Visual 14/14；
- Restart 12/12；
- Suspended Launcher 真实 Windows 进程/Job；
- Provider timeout 双向跨模型接管；
- Final Reviewer；
- Supervisor 进程真实重启（空闲状态）；
- 持久化 tasks/runs/agents 恢复。

真实阻塞：

- **两小时 soak 未运行**；
- **独立 DeepSeek/Qwen Agent 进程 kill 无法执行**；
- **真实 Agent 心跳停止无法执行**；
- **运行中 Supervisor kill 未执行**；
- **OS 低权限/AppContainer/VM 未实现**。

## 关键架构事实

DeepSeek/Qwen 是 Supervisor 进程内 HTTP Provider，不是独立 Agent 进程。因此：

- 不能单独 kill DeepSeek/Qwen Agent PID；
- Provider timeout 与 Agent process kill 是不同故障；
- 不能用 timeout 冒充进程崩溃。

## Git

```text
基线 = 64aab3a
本阶段分支 = p3-10
审计 = f22b79b
最终提交 = 见 Git
```

## 最终状态分类

| 项目 | 状态 |
| --- | --- |
| 2 小时压力 | NOT_RUN |
| DeepSeek Agent kill | BLOCKED |
| Qwen Agent kill | BLOCKED |
| Provider timeout | REAL_PASS |
| Agent 心跳停止 | BLOCKED |
| Supervisor 运行中 kill | PARTIAL |
| 预算暂停 | TEST_PASS |
| Final Reviewer | REAL_PASS |
| Dashboard | REAL_PASS |
| 安全隔离 | PARTIAL |
| 单元测试 | TEST_PASS 79/79 |
| Git clean | PASS |

## 未完成与下一步

1. Agent 子进程化，才能真实验证 PID kill/Job/心跳；
2. 2 小时 soak 与资源监控；
3. 运行中 Supervisor kill 的 checkpoint/续接；
4. 低权限账户/AppContainer/VM；
5. Codex 额度恢复后的真实验收；
6. 真实预算耗尽（隔离测试环境）。

本阶段没有把模拟、短测、Provider timeout 冒充真实进程故障或两小时压力。
