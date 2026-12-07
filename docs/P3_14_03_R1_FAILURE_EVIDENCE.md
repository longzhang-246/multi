# P3-14-03-R1 失败证据

## DS→GPT

| 项目 | 值 |
| --- | --- |
| 原 Provider | deepseek |
| 目标 Provider | openai |
| 原故障 | 受控 timeout |
| GPT 原始内容 | `\u0000` |
| 写入目标 | **否** |
| 重生成次数 | 1（共 2 次调用） |
| 最终状态 | Failed |
| Review/Final/Integrator | 未执行 |
| Commit | 无 |
| Worktree | 保留 |

原始响应：

`docs/evidence/failover-deepseek-to-openai-r1-openai-response.json`

## 安全结果

- NUL 未写入；
- 原文件保留；
- 失败明确；
- 没有伪造 Completed；
- 没有错误 commit；
- 没有无限重试。

## 全部候选失败

**NOT_RUN**：本次只验证了 DS→GPT 目标失败，没有关闭所有候选做独立 Run。  
TaskStatus `Completed → Blocked` 转换已加入，但本次任务最终为 Failed，不是 Blocked。
