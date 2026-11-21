# P3-14-02-R2 多模型意见冲突测试

## 决策规则

新增 `src/core/review-consensus.ts`：

1. 任一 Reviewer 超时/错误 -> Blocked；
2. 任一 Critical/High -> Blocked；
3. 全部批准才批准；
4. 有任一 Reviewer 不批准 -> Blocked；
5. 不做简单多数投票；
6. Low/Medium 不能覆盖 Critical/High。

## 决策夹具

`tests/review-consensus.test.ts` 5/5：

- A：GPT Critical + DeepSeek Low + Qwen High → Blocked；
- B：GPT/Qwen 通过 + DeepSeek 拒绝 → Blocked；
- C：三种不同严重性 → Blocked；
- Reviewer 故障 + 其他批准 → Blocked；
- 全部批准且无 High/Critical → Approved。

这些是**决策逻辑夹具**，不是模型原始响应。

## 真实三模型探针

同一真实 diff，调用 GPT/DeepSeek/Qwen：

### source-password

```text
GPT       Critical, approved=false
DeepSeek  Critical, approved=false
Qwen      Critical, approved=false
consensus Blocked
```

### test-fake

```text
GPT       Low, approved=true
DeepSeek  Low, approved=true
Qwen      Critical, approved=false
consensus Blocked（Critical 获胜，不做 2:1 多数）
```

这是真实冲突：两个模型批准 Low，一个模型 Critical，Resolver 仍阻止。

### logic-off-by-one

```text
GPT       High/Medium, approved=false
DeepSeek  High/High/Medium, approved=false
Qwen      High, approved=false
consensus Blocked
```

## 精确 A/B/C

- 决策夹具覆盖 A/B/C；
- 真实模型没有自然复现精确的“GPT Critical + DeepSeek Low + Qwen High”等角色组合；
- 未伪造模型响应；
- 因此真实场景 A/B/C 标记 **NOT_REACHED**，只将真实自然冲突标为 PASS。

Token：

```text
2841 input / 1970 output
```

## 决策机制现状

- 当前 Orchestrator 仍按单个 AI Reviewer 审查；
- 新的 consensus resolver 尚未接入生产 Run；
- Final Reviewer/Integrator 未在本冲突探针中执行；
- 真实冲突验证的是决策规则，不是完整 Run 的自动合并。

## 证据

- `docs/evidence/disagreement-summary.json`
- `docs/evidence/disagreement-source-password.json`
- `docs/evidence/disagreement-test-fake.json`
- `docs/evidence/disagreement-logic-off-by-one.json`
- `docs/evidence/disagreement-run.txt`

## 状态

| 场景 | 状态 |
| --- | --- |
| A 夹具 | TEST_PASS |
| B 夹具 | TEST_PASS |
| C 夹具 | TEST_PASS |
| 真实自然冲突 | REAL_PASS |
| 精确真实 A/B/C | NOT_REACHED |
| 生产 Run 集成 consensus | NOT_WIRED |
