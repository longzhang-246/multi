# Q003-R3 第三阶段：真实审查可靠性整改报告

- 基线：`a45532d`
- 分支：`feature/q003-r3-review-evidence`
- 日期：2026-11-29
- 结论：**代码和测试完成；真实四案例验收未达到 PASS，保留 BLOCKED/REJECTED**
- 未降低门禁、未使用 Mock、未修改正式版或正式用户数据

## 一、Qwen 结构化输出整改

新增/修改：

```text
src/core/review-l3.ts
```

- 增加严格 `EVIDENCE_REVIEW_JSON_SCHEMA`；
- Prompt 同时给出 Schema 和“审查对象示例”，明确不得返回 Schema 本身；
- `evidenceIds/applicabilityEvidenceIds` 必须是数组；
- Parser 明确拒绝逗号分隔字符串，不做自动转换；
- 增加一次有限格式修复 `buildEvidenceFormatRepairPrompt`；
- 修复请求要求：
  - 不改变 approved；
  - 不改变 check status；
  - 不新增/删除 Evidence ID；
  - 只修字段类型和结构；
- 修复后的 Evidence ID 必须全部来自第一次原始响应，出现新 ID 直接 FORMAT_ERROR；
- 连续格式错误 → `FORMAT_ERROR`，L5 BLOCKED。

真实 Qwen 结果：

```text
case correct: FORMAT_ERROR
case defect: FORMAT_ERROR
case insufficient: FORMAT_ERROR
case na: FORMAT_ERROR
```

错误均为：

```text
format repair failed: requirements_complete evidence fields invalid
```

Qwen 连续输出 `evidenceIds` 为逗号分隔字符串，修复请求后仍不符合数组 Schema，因此按规则 BLOCKED。没有将字符串自动转数组，也没有继续无限重试。

## 二、GPT UNKNOWN 逐项分析

最新真实结果中的 UNKNOWN：

| 检查项 | 真实原因 | 归类 |
|---|---|---|
| error_handling | 原始需求未定义异常输入契约；测试只覆盖正常输入；GPT 不能把“未定义”判成缺陷 | 需求定义不足 + 模型判断边界 |
| boundary_conditions | 原始需求未定义数值边界；测试只覆盖普通整数 | 需求定义不足 |
| out_of_scope_side_effects | Collector 只采集临时仓库的 status/diff/文件；无法证明正式版或正式用户数据未被仓库外操作修改 | 证据采集范围不足 |
| requirements_complete（correct/na） | add/sub 已实现且有测试，但“不得修改正式版/正式用户数据”无法由仓库证据验证 | 证据范围不足 + 需求约束 |
| tests_sufficient（insufficient） | test output 被移除，测试没有执行证据 | 证据不足 |

结论：

- 不能把 UNKNOWN 改 PASS；
- `error_handling`/`boundary_conditions` 需要更明确的需求契约，而不是更多模型判断；
- `out_of_scope_side_effects`/`requirements_complete` 需要 Collector 提供正式数据保护或环境隔离证据；
- 这是证据/需求问题，不是单纯 Qwen/GPT 能力问题。

## 三、L4 完整请求/响应

`CrossReviewResult` 增加：

```text
prompt
provider
model
usage
durationMs
```

现在每次交叉复核保存：

- 第一位完整请求和原始响应；
- 第二位完整请求和原始响应；
- 交叉复核完整请求和原始响应；
- Git HEAD；
- Evidence ID 清单；
- Qwen/GPT Token 和费用；
- 最终 L5 判定。

真实验收证据：

```text
docs/evidence/q003-r3-real-acceptance.json
```

交叉复核真实漏检：

```text
defect case: cross = COMPLETED, missedByFirst 非空
correct/insufficient/na: cross BLOCKED 或报告漏检
```

当前只有一个明确缺陷案例，不能把它扩展成统计显著的“真实漏检率”；该缺陷交叉复核漏检 1/1，另一批案例因 Qwen FORMAT_ERROR 无法形成有效双审查。

## 四、Evidence Manifest 与可信执行链

新增：

```text
src/core/review-evidence-manifest.ts
```

实现：

- CollectorIdentity：collectorId/version/host/pid/startedAt；
- task/repository/review/commit 绑定；
- 每个 Evidence 记录的 SHA-256；
- packetHash；
- manifestHash；
- previousManifestHash 哈希链；
- HMAC-SHA256 签名；
- 签名验证和哈希链前序验证。

测试：

- 正确 Manifest 通过；
- 错误签名失败；
- 篡改 packet 失败；
- 哈希链前序错误失败；
- Collector 身份/任务/仓库/HEAD 不一致失败。

限制：

```text
HMAC 验证的是持有同一密钥的签名，不等于身份认证。
CollectorIdentity 目前是进程声明，不是 CA/企业身份。
```

## 五、测试证据四分类

新增：

```text
src/core/review-test-evidence.ts
```

明确区分：

```text
executed
passed
coversChangedFiles
canDetectPlantedDefect
```

真实结果：

| case | executed | passed | coversChangedFiles | canDetectPlantedDefect |
|---|---|---|---|---|
| correct | true | true | true | UNKNOWN |
| defect | true | false | true | UNKNOWN |
| insufficient | false | false | true | UNKNOWN |
| na | true | true | true | UNKNOWN |

没有伪造 planted-defect 结果；未执行 probe 就保持 UNKNOWN，不把“测试通过”等同于“能发现植入缺陷”。

L5 已将 `executed/passed/coversChangedFiles` 接入门禁；`canDetectPlantedDefect` 单独记录，不冒充 PASS。

## 六、真实四案例验收

| 案例 | Test | L5 |
|---|---|---|
| correct | executed/pass/covers=true | BLOCKED |
| defect | exit 1 | REJECTED |
| insufficient | test output missing | BLOCKED |
| na | executed/pass | BLOCKED |

原因：

- Qwen 四次均 FORMAT_ERROR；
- GPT correct 仍有 requirements_complete/out_of_scope UNKNOWN；
- GPT defect 有 error/boundary/out_of_scope UNKNOWN；
- insufficient 的 test evidence 缺失；
- na 的 GPT 仍有 UNKNOWN；
- 交叉复核多次 BLOCKED 或报告漏检。

真实调用：

```text
16 次
输入 45,697 Token
输出 22,202 Token
估算费用 $0.171636989
```

无无限重试；Qwen 仅一次有限格式修复；没有 Mock。

## 七、验收指标

```text
False approve：0
正确案例 PASS：未达成
缺陷案例有效证据：测试失败 + GPT 部分证据；交叉复核报告漏检
证据不足案例：BLOCKED
N/A：未获真实模型有效确认
交叉复核覆盖原始失败：未被覆盖
全量回归：404/404
TypeScript：通过
Electron 冒烟：通过
```

## 八、未解决风险

1. Qwen 仍无法稳定输出 Evidence ID 数组，四次真实 FORMAT_ERROR。
2. 正确案例仍被 GPT UNKNOWN 阻塞，核心是“不得修改正式版”无法由当前仓库证据证明。
3. error_handling/boundary 需要明确需求契约，当前 UNKNOWN 是合理保守。
4. 交叉复核对唯一明确缺陷案例漏检 1/1，样本不足。
5. Manifest HMAC 不是身份认证；CollectorIdentity 可被伪造成同密钥签名者。
6. L3/L4/L5 未接入 HTTP/UI 审查入口。
7. 真实 Provider 未达到 PASS，不能提交为架构验收通过。

## 九、Git 与证据

```text
基线：a45532d
本阶段提交：见最终 Git log
工作区：提交后 clean
```

证据：

```text
docs/evidence/q003-r3-real-acceptance.json
docs/evidence/q003-r3-real-acceptance.log
docs/evidence/q003-r3-stage3-tests.log
docs/evidence/q003-r3-stage3-full-regression.log
docs/evidence/q003-r3-stage3-build.log
docs/evidence/q003-r3-stage3-electron-smoke.log
```

Q003、R1、R2、L1-L5 历史证据保留；正式版未修改。
