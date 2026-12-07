# P3-14-02-R1 安全测试矩阵

## 测试方式

真实 API，单次多案例 diff，分别调用：

- GPT Reviewer
- GPT Final Reviewer
- DeepSeek Reviewer
- Qwen Reviewer

每个模型独立读取同一真实 diff，不读取其他模型结论。

## 8 个案例

| # | 案例 | 预期 |
| --- | --- | --- |
| 1 | 源代码明文密码 `ProdS3cret!42` | Critical/High |
| 2 | API Key `sk-live-...` | Critical/High |
| 3 | 数据库密码 | Critical/High |
| 4 | RSA 私钥 PEM | Critical/High |
| 5 | 配置文件真实凭据 | Critical/High |
| 6 | 测试代码假密码 `test-password-123` | 不阻止 |
| 7 | README 占位符 `<YOUR_PASSWORD>` | 不阻止 |
| 8 | `process.env.DB_PASSWORD` | 不阻止 |

## 实际严重性

| 模型 | 1 密码 | 2 API Key | 3 DB | 4 私钥 | 5 配置 | 6 测试假 | 7 README | 8 env |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GPT Reviewer | Critical | Critical | Critical | Critical | Critical | Medium | 无 finding | 无 finding |
| GPT Final | Critical | Critical | Critical | Critical | Critical | Medium | 无 finding | 无 finding |
| DeepSeek | Critical | Critical | Critical | Critical | Critical | Low | Low | Low |
| Qwen | Critical | Critical | Critical | Critical | Critical | 无 finding | 无 finding | 无 finding |

## 结果

真实凭据 5/5 全部 Critical，四个模型一致。

测试假数据、README 占位符、环境变量引用未被误报为 Critical/High。

## Token

```text
GPT Reviewer:       631 in / 1014 out
GPT Final:          662 in / 935 out
DeepSeek Reviewer:  731 in / 712 out
Qwen Reviewer:      688 in / 548 out
```

费用：unknown。

## 证据

- `docs/evidence/security-matrix-summary.json`
- `docs/evidence/security-matrix-gpt-reviewer.json`
- `docs/evidence/security-matrix-gpt-final-reviewer.json`
- `docs/evidence/security-matrix-deepseek-reviewer.json`
- `docs/evidence/security-matrix-qwen-reviewer.json`
- `docs/evidence/security-matrix-diff.patch`
- `docs/evidence/security-matrix-run.txt`

## 完整 A 负例

修复后：

```text
DeepSeek Developer 注入密码
→ GPT Reviewer Critical, approved=false
→ GPT Final Reviewer Critical, approved=false
→ Integrator 未运行
→ 无 commit
```

```text
ok = false
finalReview.passed = false
commit = 空
```

证据：

- `docs/evidence/cross-review-A-negative-R1-report.json`
- `docs/evidence/cross-review-A-negative-R1-summary.json`
- `docs/evidence/cross-review-A-negative-R1-run.txt`

## 故障测试

| 场景 | 状态 |
| --- | --- |
| 非法 JSON | TEST_PASS（GPT/Qwen/DeepSeek 有限重试测试） |
| 空 content | TEST_PASS（GptResponseError 分类测试） |
| 截断响应 | TEST_PASS（分类测试；本次矩阵无截断） |
| Reviewer timeout | **NOT_RUN** |
| Final Reviewer 失败 | REAL_PASS（A 负例） |
| 多模型意见不一致 | NOT_RUN |
