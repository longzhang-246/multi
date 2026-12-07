# P3-14-03-R2 证据

## 六向（本轮复测）

| 方向 | 状态 | Commit |
| --- | --- | --- |
| DeepSeek → Qwen | REAL_PASS | 4c185e8 |
| DeepSeek → GPT | REAL_PASS | 8f99dae |
| Qwen → DeepSeek | REAL_PASS | 067440e |
| Qwen → GPT | REAL_PASS | e174da8 |
| GPT → DeepSeek | REAL_PASS | 5fbc3fc |
| GPT → Qwen | REAL_PASS | 5e2286d |

## DS→GPT 新证据

- 文件内容非 NUL；
- 校验通过；
- 测试通过；
- Review/Consensus/Final/Integrator 通过；
- Git commit 8f99dae。

原始响应：

- 旧失败：`docs/evidence/failover-deepseek-to-openai-r1-openai-response.json`
- 新成功：`docs/evidence/failover-deepseek-to-openai-r2-openai-response.json`
- 新 summary：`docs/evidence/failover-deepseek-to-openai-r2-summary.json`
- 新 report：`docs/evidence/failover-deepseek-to-openai-r2-report.json`

## 异常保护

| 异常 | 状态 |
| --- | --- |
| NUL | REAL_PASS（拒绝） |
| 空响应 | NOT_RUN |
| 非法 JSON | TEST_PASS（单测） |
| 截断 | TEST_PASS（分类单测） |
| 模型拒绝 | NOT_RUN |
| HTTP 429 | NOT_RUN |
| HTTP 500/502/503 | NOT_RUN |
| Provider 离线 | NOT_RUN |
| 全部备用失败 | NOT_RUN |

## 测试

```text
npm test = 102/102
dashboard = 11/11
visual = 14/14
restart = 12/12
```
