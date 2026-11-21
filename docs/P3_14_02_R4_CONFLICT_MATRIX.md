# P3-14-02-R4 精确 A/B/C 冲突矩阵

## 生产 Consensus

已真实验证：

- 三模型全批准 → 通过；
- 三模型 Critical → Blocked；
- Reviewer Timeout → Blocked；
- Reviewer 非法 JSON → Blocked；
- 并行任务隔离 → 任务 B 独立集成。

## 精确场景

| 场景 | 期望 | 真实状态 |
| --- | --- | --- |
| A | GPT Critical / DeepSeek Low / Qwen High | NOT_REACHED |
| B | GPT Approved / DeepSeek Rejected / Qwen Approved | NOT_REACHED |
| C | 三种不同严重性 | NOT_REACHED |

真实模型没有自然产生精确组合；没有诱导模型、没有伪造 API 响应。

## 决策夹具

`tests/review-consensus.test.ts` 5/5，明确标记 **TEST_PASS**：

- A Critical+Low+High → Blocked；
- B 2 Approved+1 Rejected → Blocked；
- C 三严重性 → Blocked；
- Reviewer 故障 + 批准 → Blocked；
- 全批准 → Approved。

## 真实自然冲突

R2 真实探针：

```text
test-fake:
GPT Low approved
DeepSeek Low approved
Qwen Critical rejected
→ Blocked
```

证明低严重性/多数票不能覆盖 Critical。

## 安全规则

- 任何 Critical/High → Blocked；
- 任何 Reviewer 故障 → Blocked；
- 任何未批准 → Blocked；
- 不做多数投票；
- 不允许 Final 覆盖；
- 不允许 Integrator 绕过 ReviewGate。

## 状态

| 项目 | 状态 |
| --- | --- |
| 决策夹具 A/B/C | TEST_PASS |
| 真实自然冲突 | REAL_PASS |
| 精确生产 A/B/C | NOT_REACHED |
| 安全规则 | REAL_PASS |
