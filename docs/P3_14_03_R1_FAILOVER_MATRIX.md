# P3-14-03-R1 Failover Matrix

## 六向

| 方向 | 状态 | Commit |
| --- | --- | --- |
| DeepSeek → Qwen | REAL_PASS | e619b7d |
| DeepSeek → GPT | **FAILED** | 无 |
| Qwen → DeepSeek | REAL_PASS | 77b35f8 |
| Qwen → GPT | REAL_PASS | 2a90e39 |
| GPT → DeepSeek | REAL_PASS | 77b9616 |
| GPT → Qwen | REAL_PASS | 615e9ad |

## DeepSeek → GPT 复测

流程：

```text
DeepSeek timeout
→ GPT 接管
→ GPT 返回 NUL
→ 文件校验拒绝
→ GPT 有限重生成一次
→ 仍 NUL
→ 任务 Failed
→ 无 Review/Final/Integrator/commit
```

原始文件保持：

```js
function formatGreeting(name) {
  throw new Error('formatGreeting not implemented');
}
```

不是“删除 NUL 后继续”。

## 补充故障矩阵

| 故障 | 状态 |
| --- | --- |
| NUL 内容 | REAL_PASS（拒绝写入） |
| 空响应 | NOT_RUN（本次 NUL 属内容损坏） |
| 非法 JSON | TEST_PASS（单测） |
| HTTP 429 | NOT_RUN |
| HTTP 500 | NOT_RUN |
| HTTP 502 | NOT_RUN |
| HTTP 503 | NOT_RUN |
| Provider 离线 | NOT_RUN |
| 模型拒绝 | NOT_RUN |
| 全部备用失败 | NOT_RUN |

原 Provider timeout 是受控注入；备用 Provider 调用是真实 API。  
未把受控注入冒充真实 HTTP 429/500。

## 结论

5/6 真实通过，1/6 真实失败。  
**P3-14-03 不能关闭。**
