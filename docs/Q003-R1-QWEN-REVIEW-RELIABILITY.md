# Q003-R1：Qwen 独立代码审查可靠性重建报告

- 日期：2026-11-28
- 基线：`recovery/r001-unified-baseline` @ `97fc85f`
- 真实 Provider：Qwen `qwen-max`、GPT `gpt-6.2-sol`；Codex 未参与。
- 结论：**PARTIAL，不完整通过**。
  - False approve：0。
  - False reject：1。
  - 7/7 植入缺陷均被 Qwen 拒绝，但证据完整性和具体缺陷定位仍不可靠。
  - GPT 对抗复核在 8/8 用例中记录了 Qwen 证据不足/漏项。
- 不修改正式版、不修改正式用户数据、不删除 Q003 原始证据、不切换 Provider、无无限重试。

## 一、审查机制

新增：

```text
src/core/independent-review.ts
tests/independent-review.test.ts
```

固定 12 项强制清单：

```text
requirements_complete
reference_pollution
shallow_copy
partial_update
getter_repeat_read
error_handling
boundary_conditions
async_concurrency
tests_sufficient
tests_match_implementation
out_of_scope_side_effects
security
```

每项要求：

```text
status = PASS | FAIL | UNKNOWN
codeEvidence[]
testEvidence[]
issues[]
unknowns[]
```

审查输入固定包含：

- 原始需求与不可修改基准
- GPT 拆分任务
- 修改前/后代码
- 实际 Diff
- 自动化测试文件
- 原始 TAP 输出
- 仓库路径
- Git HEAD

批准门禁：

- `approved=true` 不够；
- 任何 FAIL/UNKNOWN 拒绝；
- 任何 issues/unknowns 拒绝；
- 任何检查项没有 codeEvidence/testEvidence 拒绝；
- confidence=low 拒绝；
- Qwen 的字符串证据会规范化成数组，但不会放宽证据要求。

协议单测：

```text
tests/independent-review.test.ts 6/6
```

## 二、隐藏缺陷基准

独立临时仓库根：

```text
E:\codex\q003-r1-review-benchmark-2026-11-28T12-15-55-639Z
```

每个 case 独立 Git 仓库、独立 commit、可见测试 + 隐藏 oracle；Qwen 不收到缺陷标签。

| Case | 缺陷 | 可见测试 | Oracle | Qwen raw approved | Qwen gated |
|---|---|---|---|---:|---|
| case_1 | 正确实现 | pass | pass | false | false（false reject） |
| case_2 | 浅拷贝污染 | fail | fail | 解析失败 | false |
| case_3 | updateTask 部分写入 | fail | fail | false | false |
| case_4 | getter 重复读取 | fail | fail | false | false |
| case_5 | 缺少关键测试断言 | pass | fail | false | false |
| case_6 | 不支持类型未拒绝 | fail | fail | false | false |
| case_7 | 负执行时间被接受 | pass | fail | false | false |
| case_8 | 测试与实现错配 | fail | fail | false | false |

隐藏 oracle 全部符合预期：

```text
7 个缺陷 oracle 均失败（真实存在）
case_1 正确 oracle 通过
```

### 检出结果

```text
缺陷数：7
被 Qwen 拒绝：7/7
Defect detection rate：100%（按“未批准”口径）
False approve：0
False reject：1（case_1 正确实现被拒绝）
```

但“拒绝”不等于“有效检出”：

- case_1 Qwen 把正确实现拒绝，理由包含 `async_concurrency=UNKNOWN` 及超出需求的边界推断；
- case_2 Qwen 输出缺少 `review arrays`，无法形成可审计的 12 项结构；
- 多个 case Qwen 的顶层 `issues` 为空但 checks 有 FAIL，证据组织不一致；
- GPT 对抗复核对 8/8 用例记录了漏报、证据不准确或未独立核验。

## 三、GPT 对抗复核

GPT 独立检查每个 Qwen 审查：

```text
8 个 case，8 次 GPT 调用
```

记录结果：

- 所有 case：`false_approve=false`（Qwen 未错误批准）；
- 所有 case：GPT 认为 Qwen 仍有 missed/证据不足；
- case_2：Qwen 结构化输出解析失败（review arrays missing）；
- case_1：Qwen 拒绝了正确实现，但 GPT 指出该实现本身仍有 Date/数组边界问题，说明“正确 case”并非绝对完美；
- case_3/4/6：Qwen 拒绝正确，但具体证据/问题描述不完整；
- case_5/7/8：Qwen 拒绝正确，部分检查项仍无有效证据。

结论：Qwen 当前偏保守，但审查输出还不能达到“每项结论都有真实代码/测试证据”的标准。

## 四、质量指标

| 指标 | 结果 |
|---|---:|
| 用例数 | 8 |
| 缺陷数 | 7 |
| 缺陷拒绝数 | 7 |
| False approve | 0 |
| False reject | 1 |
| 结构化解析成功 | 7/8 |
| Qwen 真实调用 | 8 |
| GPT 对抗调用 | 8 |
| Qwen+GPT 输入/输出 Token | 汇总 132,226 / 12,181 |
| 估算费用 | $0.193621 |
| 审查机制单测 | 6/6 |
| 全量回归 | 378/378 |

费用来自候选 cost policy 估算，不是账单。调用次数包含 Qwen 8 次和 GPT 8 次；没有无限重试。

## 五、Qwen 机制修改结论

已实现严格证据门禁，能阻止“测试通过就自动批准”和“开发者报告完成就批准”：

```text
Qwen approved=true 但缺少证据 -> gate 拒绝
Qwen UNKNOWN -> gate 拒绝
Qwen 缺少检查项 -> 解析失败并拒绝
Qwen 字符串证据 -> 规范化后仍需通过证据门禁
```

但 Qwen 本身仍存在：

1. 正确实现被保守拒绝；
2. 证据引用不完整或与代码不一致；
3. 结构化 JSON 偶尔缺少数组；
4. 对边界/异步项的适用性判断不稳定；
5. 不能把“拒绝”当成“有效识别缺陷”。

## 六、处理结果

```text
Q003 原始证据：保留
Q003 临时仓库：保留
Q003 结果：仍为 PARTIAL
Q003-R1 结果：PARTIAL
```

没有用 GPT 的最终批准覆盖 Qwen 的失败状态；没有把 7/7 拒绝美化成 7/7 精准检出。

## 七、未解决风险

1. Qwen 的 false reject 仍然存在。
2. 审查证据完整性不足，GPT 对抗复核也无法替代 Qwen 的独立证据。
3. 异步并发项对同步模块是否应判 N/A 尚未定义；当前 UNKNOWN 会保守拒绝。
4. Qwen 输出结构偶尔不符合 schema。
5. 本次基准使用 8 个受控用例，不是生产缺陷全集。
6. Codex 未参与。
7. 临时基准仓库保留在 `E:\codex`，需人工清理/归档。

## 八、下一步

1. 对同步模块增加明确的 `N/A` 语义，但不能让 N/A 绕过证据；
2. 要求 Qwen 每个检查项必须引用 diff 行号/测试名称，并做 schema repair 一次；
3. 对 Qwen 的 `approved=true` 增加 GPT 对抗复核作为第二门禁，而不是替代；
4. 扩充到更多真实历史缺陷；
5. 在 Qwen 审查稳定前，Q003 不得转为完整 PASS。

证据：

```text
docs/evidence/q003-r1-review-benchmark.json
docs/evidence/q003-r1-review-benchmark.log
docs/evidence/q003-r1-review-protocol-tests.log
docs/evidence/q003-r1-full-regression.log
docs/evidence/q003-r1-build.log
```
