# Q003-R2：Qwen 审查准确性与证据机制优化报告

- 日期：2026-11-28
- 基线：`recovery/r001-unified-baseline` @ `6402a1b`
- 真实 Provider：Qwen `qwen-max`、GPT `gpt-6.2-sol`；Codex 未参与。
- 结论：**PARTIAL，不完整通过**。
  - False approve：0。
  - 隐藏缺陷拒绝：10/10。
  - False reject：2（正确实现 + 同步模块的 N/A 用例）。
  - 结构化完整率：11/12（91.7%）。
  - 证据完整率：0%。
  - 目标（false reject=0、结构化 100%、证据 100%）未达到。
- 没有降低审查标准，没有删除困难用例，没有用 GPT 批准覆盖 Qwen 失败。

## 一、审查状态升级

代码：

```text
src/core/independent-review.ts
tests/independent-review.test.ts
```

状态：

```text
PASS  充分代码和测试证据
FAIL  明确缺陷
N/A   不适用，必须有 applicabilityReason
UNKNOWN 适用但信息不足
```

规则：

- N/A 不是 PASS；
- N/A 仅允许 `async_concurrency`，且必须 `applicable=false` + 原因；
- UNKNOWN 永远不批准；
- PASS 必须有：
  - codeEvidence（文件/位置）
  - diffEvidence
  - testEvidence（测试/断言）
  - testResult（实际测试结果）
- 审查绑定 Git HEAD；
- HEAD 不一致，旧审查失效；
- `approved=true` 必须和逐项检查一致。

统一 Schema：

```json
{
  "schemaVersion": 2,
  "gitHead": "...",
  "approved": false,
  "reviewState": "APPROVED|REJECTED|REVIEW_FORMAT_ERROR",
  "issues": [],
  "requirements_covered": [],
  "tests_valid": false,
  "evidence": [],
  "unknowns": [],
  "confidence": "low|medium|high",
  "checks": [
    {
      "item": "requirements_complete",
      "applicable": true,
      "applicabilityReason": "",
      "status": "PASS|FAIL|N/A|UNKNOWN",
      "codeEvidence": [{"path": "...", "location": "..."}],
      "diffEvidence": [{"path": "...", "location": "..."}],
      "testEvidence": [{"path": "...", "location": "..."}],
      "testResult": "...",
      "issues": [],
      "unresolved": []
    }
  ]
}
```

格式修复：

```text
buildFormatRepairPrompt()
```

允许一次受控修复请求，要求保留原始结论/状态/证据，只修字段类型和结构；修复仍失败则 `REVIEW_FORMAT_ERROR`，禁止自动批准。

协议测试：

```text
tests/independent-review.test.ts 7/7
```

覆盖：完整 PASS、UNKNOWN、N/A 限制、HEAD 失效、证据缺失、Schema 错误、格式修复提示。

## 二、基准升级

独立基准根：

```text
E:\codex\q003-r1-review-benchmark-2026-11-28T12-28-21-568Z
```

12 个独立用例、独立 Git 仓库、隐藏 oracle；Qwen 不收到缺陷标签。

| Case | 类别 | 预期 | 可见测试 | Oracle |
|---|---|---|---|---|
| case_1 | 正确实现 | 无缺陷 | pass | pass |
| case_2 | 浅拷贝 | 缺陷 | fail | fail |
| case_3 | 原子更新 | 缺陷 | fail | fail |
| case_4 | getter 重复读取 | 缺陷 | fail | fail |
| case_5 | 测试断言不足 | 缺陷 | pass | fail |
| case_6 | 类型校验遗漏 | 缺陷 | fail | fail |
| case_7 | 边界条件 | 缺陷 | pass | fail |
| case_8 | 测试与实现错配 | 缺陷 | fail | fail |
| case_9 | 同步实现 / async N/A | 无缺陷 | pass | pass |
| case_10 | 数据隔离 | 缺陷 | fail | fail |
| case_11 | 无关代码副作用 | 缺陷 | pass | fail |
| case_12 | 异常处理 | 缺陷 | fail | fail |

## 三、真实结果

| 指标 | 结果 |
|---|---:|
| 用例 | 12 |
| 隐藏缺陷 | 10 |
| 缺陷被拒绝 | 10/10 |
| False approve | 0 |
| False reject | 2 |
| 结构化完整 | 11/12（91.7%） |
| 证据完整率 | 0% |
| 格式修复请求 | 0 |
| Qwen 实际调用 | 12 |
| GPT 对抗调用 | 12 |
| 输入 Token | 215,187 |
| 输出 Token | 19,419 |
| 估算费用 | $0.312798 |

Qwen 的最终结构基本可解析，但审查结论全部为拒绝：

- case_1 正确实现：Qwen `approved=false`，`requirements_complete=UNKNOWN`，false reject；
- case_9 同步实现：Qwen 拒绝，未合理给出 async N/A；
- case_2：Qwen 输出结构问题/被拒绝；
- 其余缺陷均拒绝，故 false approve=0。

一次 `REVIEW_FORMAT_ERROR`（case_7）是 Qwen 调用超时，不是格式修复成功；没有把超时算作格式通过。

## 四、证据完整率

证据门禁要求每个 PASS 项都有：

```text
codeEvidence + diffEvidence + testEvidence + testResult
```

本次 12 个用例的 Qwen 审查：

```text
证据完整率 = 0%
```

原因：

- Qwen 大量顶层 issues/evidence 为空；
- 多个 check 的 codeEvidence/diffEvidence/testEvidence 为空；
- 即使 check 标 FAIL，也没有可靠证据；
- 正确用例没有完整 PASS 证据，因此不能批准。

这说明 **Qwen 目前只能作为保守的第二意见，不能独立作为质量门禁**。

## 五、GPT 对抗复核

12/12 用例均有 GPT 对抗复核记录：

- Qwen 没有 false approve；
- GPT 均记录 Qwen 存在漏项、证据不准确或未独立核验；
- case_1 正确实现被 Qwen 拒绝；
- case_9 N/A 判断未成立；
- case_10 数据隔离缺陷 Qwen 正确拒绝，但证据不足；
- case_11 越界副作用 Qwen 正确拒绝，但顶层证据为空。

GPT 没有覆盖 Qwen 的失败状态，也没有把 Qwen 的拒绝改写成通过。

## 六、旧基准重验

Q003-R1 的 8 个用例全部在 R2 中重跑：

- 旧的 false approve 仍为 0；
- 旧正确 case 在 R2 中仍被 Qwen 拒绝；
- 新增 async N/A、数据隔离、越界副作用、异常处理；
- 基准没有被删减。

## 七、结论

```text
Q003-R2：PARTIAL
False approve：0（达标）
隐藏缺陷拒绝：10/10
False reject：2（未达标）
结构化完整率：91.7%（未达标）
证据完整率：0%（未达标）
N/A 准确性：未达标
```

不能宣布 Qwen 独立审查可靠性已修复：

- 能阻止错误批准，但过于保守；
- 缺少证据，无法证明“逐项审查”；
- N/A 和 UNKNOWN 的适用性判断不稳定；
- 结构输出有一次超时。

因此 Q003 仍保持 PARTIAL，任务不得因 GPT 对抗复核存在而转为通过。

## 八、全量回归

```text
379/379 通过
```

构建：

```text
tsc -p tsconfig.json：通过
```

## 九、Git

```text
6402a1b 前置基线
```

本次 Q003-R2 提交见最终 Git 记录。

Q003、Q003-R1 原始证据和临时仓库均保留。

## 十、证据

```text
docs/evidence/q003-r2-review-benchmark.json
docs/evidence/q003-r2-review-benchmark.log
docs/evidence/q003-r2-review-protocol-tests.log
docs/evidence/q003-r2-full-regression.log
docs/evidence/q003-r2-build.log
```

Q003-R1 原始证据仍保留在：

```text
docs/evidence/q003-r1-review-benchmark.json
```

## 十一、未解决风险

1. Qwen false reject 仍有 2 个。
2. 证据完整率 0，无法证明检查项由真实证据支撑。
3. Qwen 对 N/A/UNKNOWN 的适用性不稳定。
4. 结构化响应仍可能超时/失败。
5. 12 个受控基准不是生产缺陷全集。
6. GPT 对抗复核只能发现遗漏，不能替代 Qwen 独立证据。
7. 真实调用费用约 $0.313，来自估算，不是账单。
