# P3-14-02-R2 Reviewer 真实 Timeout 测试

## 目标

验证四个入口的真实网络 Timeout：

- GPT Reviewer
- GPT Final Reviewer
- DeepSeek Reviewer
- Qwen Reviewer

使用真实 API 客户端，将 timeout 设为 1ms，使真实请求被 AbortSignal 中止；不是 Mock。

## 结果

| Reviewer | Timeout 识别 | Approved | 耗时 | 重试 |
| --- | --- | --- | ---: | --- |
| GPT Reviewer | 是 | false | 44ms | 2 次 |
| GPT Final Reviewer | 是 | false | 3ms | 2 次 |
| DeepSeek Reviewer | 是 | false | 2ms | 1 次 |
| Qwen Reviewer | 是 | false | 1ms | 1 次 |

错误：

```text
GPT: ReviewOutputError / timeout: GPT 请求超时
GPT Final: ReviewOutputError / timeout: GPT 请求超时
DeepSeek: TimeoutError / The operation was aborted due to timeout
Qwen: AbortError / This operation was aborted
```

所有入口：

- Timeout 被识别；
- 未返回 Approved；
- 有限重试（GPT 2 次，其余 1 次）；
- 无无限重试；
- elapsed < 50ms；
- raw/错误已保存。

## 其他独立任务

**NOT_RUN**：本次只验证 Reviewer 入口，没有并发运行一个正常 Reviewer/Task 来证明故障隔离。

## 证据

- `docs/evidence/timeout-summary.json`
- `docs/evidence/timeout-gpt-reviewer.json`
- `docs/evidence/timeout-gpt-final-reviewer.json`
- `docs/evidence/timeout-deepseek-reviewer.json`
- `docs/evidence/timeout-qwen-reviewer.json`
- `docs/evidence/timeout-run.txt`

## Token

Timeout 请求未产生 usage；Token 不可用，状态 unknown。
