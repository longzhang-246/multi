# P3-14-03 失败与故障证据

## 六向失败

### DeepSeek → GPT

- 原 Provider 受控 timeout；
- 目标 GPT 返回 NUL 文件内容；
- 测试失败；
- 任务 Failed；
- 无 Review/Final/Integrator/commit；
- 原始 `openai-response.json` 保留。

状态：**FAILED**，不伪造成功。

## 故障类型覆盖

| 故障 | 状态 |
| --- | --- |
| API Timeout | 六向原 Provider 注入 timeout；目标 fallback 真实 |
| HTTP 429 | NOT_RUN |
| HTTP 500/502/503 | NOT_RUN |
| Provider 离线 | NOT_RUN |
| 空响应 | DS→GPT 出现空/NUL 内容，FAILED |
| 非法 JSON | 单测有 schema/retry；接管矩阵 NOT_RUN |
| 模型拒绝 | NOT_RUN |
| 输出不完整 | DS→GPT NUL/失败 |
| Worker 执行失败 | DS→GPT 测试失败 |

## 全部候选失败

**NOT_RUN**：本次矩阵没有强制关闭全部候选；已有 maxTakeovers 保护，但未真实验收。

## 状态机

`Completed → Blocked` 已合法化并验证；失败任务不会在 Dashboard 显示为成功（本次 DS→GPT 是 Failed）。

## 证据

- `failover-deepseek-to-openai-report.json`
- `failover-deepseek-to-openai-summary.json`
- `failover-deepseek-to-openai-run.txt`
