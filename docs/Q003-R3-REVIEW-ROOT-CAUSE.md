# Q003-R3 前置诊断：独立审查系统根因与架构优化

- 日期：2026-11-29
- 基线：`recovery/r001-unified-baseline` @ `19565d7`
- 性质：架构诊断与设计，未全面重写 `independent-review.ts`
- 本轮未发起新的付费模型调用；基于 Q003-R2 真实调用记录和本地基准证据分析
- 未修改正式版、正式用户数据、Q003/Q003-R1/Q003-R2 原始证据

## 一、结论摘要

Qwen 当前不是“独立审查通过率不够”，而是：

```text
Qwen 能按 Schema 输出 12 项检查
但不会/不能为 PASS 项填写真实 code/diff/test 证据
Qwen 系统性选择拒绝
门禁只能拒绝，无法验证它是否真正审查
```

责任排序：

| 责任源 | 严重度 | 结论 |
|---|---|---|
| 证据采集机制缺失 | P0 | 没有程序化 Evidence Collector，要求模型自己填写证据 |
| Qwen 模型能力/行为 | P0 | 能输出 Schema，但证据字段大量 null，系统性全部拒绝 |
| 提示词设计 | P1 | 12 项 + 大段上下文 + 样例证据，模型无法稳定引用 |
| 输出协议 | P1 | Schema 严格，但允许空数组通过解析；格式修复未真正被验证 |
| 门禁逻辑 | P1 | 拒绝逻辑正确，但证据完整率公式只统计 PASS，导致 0% 不具解释力 |
| 基准设计 | P1 | case_1 参考实现有争议；case_7 超时被计入检出；缺少“证据不足”类用例 |
| GPT 对抗复核 | P1 | benchmark 的 GPT Prompt 编码损坏，复核可靠性受影响 |

## 二、Q003-R2 指标复核

原始报告写：

```text
隐藏缺陷拒绝 10/10
False approve 0
False reject 2
结构化完整率 91.7%
证据完整率 0%
```

复核后需要拆分：

```text
名义上被拒绝的缺陷：10/10
可形成结构化审查的缺陷：9/10
case_7 是调用超时 / REVIEW_FORMAT_ERROR，不是有效审查后拒绝
```

所以不能把 `10/10` 当作“Qwen 实际检出 10 个缺陷”。更准确的表述：

```text
有效审查缺陷 9 个，全部被拒绝
case_7 未形成有效审查
False approve 仍为 0
False reject 仍为 2
```

证据：

```text
docs/evidence/q003-r3-diagnosis.json
docs/evidence/q003-r2-review-benchmark.json
```

## 三、132 个检查项的真实证据状况

对 Q003-R2 的 12 个用例、132 个 check 统计：

```text
检查项总数：132
PASS：55
FAIL：16
N/A：0
UNKNOWN：61

PASS 中带 codeEvidence：0
PASS 中带 diffEvidence：0
PASS 中带 testEvidence：0
PASS 中带 testResult：4
PASS 中同时具备完整证据：0

顶层 evidence 为空的用例：11/12
```

Qwen 原始输出示例（case_1）：

```json
{
  "approved": false,
  "evidence": [],
  "checks": [
    {
      "item": "shallow_copy",
      "status": "PASS",
      "codeEvidence": null,
      "diffEvidence": null,
      "testEvidence": null,
      "testResult": ""
    }
  ]
}
```

这不是“证据完整率低”，而是**Qwen 没有提供可审计证据**。

## 四、责任源分解

### 1. Qwen 模型能力/行为（P0）

证据：

- Qwen 能输出 `schemaVersion=2`、12 个 item、状态枚举；
- 但 PASS 项 `codeEvidence/diffEvidence/testEvidence` 几乎全部为 null；
- `requirements_complete` 几乎总是 UNKNOWN；
- 顶层 `approved` 全部为 false；
- 结论是保守拒绝，不是逐项验证。

判断：

```text
Qwen 具备结构化输出能力
不具备/未被引导出“从长上下文复制精确证据”的能力
```

不能把全部拒绝等同于审查能力。

### 2. 证据采集机制缺失（P0）

当前调用方直接把：

```text
beforeCode / afterCode / diff / testFile / testOutput
```

塞进 Prompt，要求 Qwen自己生成文件/位置/测试断言。

问题：

- 没有 evidence_id；
- 没有行号切片；
- 没有文件哈希；
- 没有 git diff 的结构化变更清单；
- 没有测试命令/退出码绑定；
- Qwen 只能从长文本中复制，容易省略或编造。

这是架构问题，不是单纯 Prompt 问题。

### 3. Prompt 设计（P1）

`src/core/independent-review.ts:80-137`

问题：

- 12 项清单 + 大段代码/测试 + 完整 Schema 样例，单次 Prompt 约 9K-10K Token；
- 样例中包含占位证据 `src/file.js`、`L1-L10`，可能诱导模型复制占位结构但不填真实值；
- 没有“证据 ID 列表”；
- 没有要求先引用证据 ID，再下结论；
- 没有分阶段：先建立证据索引，再审查，再生成 JSON。

### 4. 输出协议/解析器（P1）

`src/core/independent-review.ts:158-230`

- `evidenceArray` 接受字符串/null；null 被归一化为空数组；
- 因此结构合法但证据为空，门禁只能拒绝；
- `evidenceCompleteness`（`263` 起）只统计 PASS 项；
- 全部拒绝时该值必然为 0，不能说明“有无证据”；
- `formatRepair` 代码存在，但 R2 没有一次真正的格式修复成功记录；
- 一次超时被标记 `REVIEW_FORMAT_ERROR`，不是格式修复。

### 5. 门禁逻辑（P1）

`src/core/independent-review.ts:233-260`

门禁本身没有放水：

- 缺 code/diff/test/testResult 拒绝；
- UNKNOWN/FAIL 拒绝；
- N/A 只允许 async_concurrency，且必须有理由。

但门禁只校验“数组非空”，没有校验：

- 路径是否存在于仓库；
- 行号/位置是否落在实际文件；
- 测试名称是否存在于测试文件；
- 测试结果是否与真实 test output 一致；
- evidence_id 是否由采集器签发。

所以即使 Qwen 编造证据，也可能通过“非空”检查。

### 6. N/A 适用性（P1）

`async_concurrency` 规则被允许 N/A，但当前没有程序化适用性建议。

Qwen 在 case_9（同步实现、无并发需求）仍然：

```text
async_concurrency = UNKNOWN
```

门禁正确拒绝，结果形成 false reject。需要由 Evidence Collector 先给出 N/A 建议，再由 Qwen 确认。

### 7. 基准设计（P1）

问题：

- `case_1` 被标为“正确实现”，但 GPT 对抗复核发现了 Date/数组边界问题；参考实现并非绝对正确。
- `case_7` 调用超时，被当前指标算作“拒绝”，导致 10/10 虚高。
- `case_9` 的 async N/A 没有程序化 Applicability，测试预期与 Qwen 输入不一致。
- 缺少“证据不足”专门用例。
- 隐藏 oracle 有些是检查测试源码字符串，不是纯行为 oracle。
- 当前指标以“拒绝率”代替“有证据检出率”。

### 8. GPT 对抗复核 Prompt 编码损坏（P0/P1）

`scripts/q003-r1-review-benchmark.js:182-197`

实际文件中 GPT 对抗复核 Prompt 是乱码：

```text
浣犳槸 GPT 瀵规姉澶嶆牳鑰?..
鍘熷闇€姹?..
```

这会让 GPT 对抗复核的输入不可靠；不能把本次 GPT 的 `missed:true` 当作完全可信的独立结论。

### 9. 门禁 vs 证据公式

当前 `evidenceCompleteness`：

```ts
const applicable = review.checks.filter((check) => check.status !== 'N/A');
const complete = applicable.filter((check) => check.status === 'PASS' && ...);
```

问题：

- 先排除 N/A，再只统计 PASS；
- 全部拒绝时没有分母意义上的证据统计；
- 不能衡量 FAIL 项是否有证据；
- 目标要求“适用检查项的证据完整率”，应统计所有 applicable 检查的证据字段，而不是只统计 PASS。

## 五、建议的统一 Evidence Collector

建议新增（不在本任务实施）：

```text
src/core/review-evidence-collector.ts
src/core/review-evidence-types.ts
src/core/review-evidence-resolver.ts
```

核心数据类型：

```ts
interface ReviewEvidencePacket {
  taskId: string;
  repositoryId: string;
  commitHash: string;
  reviewId: string;
  evidenceId: string;
  requirement: string;
  acceptance: string;
  repositoryPath: string;
  changedFiles: string[];
  diff: string;
  fileSlices: Array<{ path: string; startLine: number; endLine: number; sha256: string; excerpt: string }>;
  testFiles: string[];
  testCommand: string;
  testExitCode: number;
  testOutput: string;
  buildResult: { command: string; exitCode: number; output: string };
  createdAt: string;
}
```

采集器只执行白名单只读命令：

```text
git rev-parse HEAD
git status --short
git diff --name-only
git diff
node --test ...
npm run build
```

每个证据记录：

```text
evidence_id = sha256(taskId + repositoryId + commitHash + source + range)
```

Qwen 只能返回 `evidence_id`，不得自行生成路径/行号/测试结果。

Resolver 必须验证：

- evidence_id 存在于 packet；
- path 在 changedFiles 或 testFiles；
- 行号在文件范围；
- test 名称存在；
- testResult 与 packet 的 exitCode/stdout 一致；
- commitHash 与 review HEAD 一致。

## 六、N/A 机制设计

程序先生成 `ApplicabilitySuggestion`：

```ts
interface ApplicabilitySuggestion {
  item: ReviewChecklistItem;
  suggested: 'APPLICABLE' | 'N/A';
  reason: string;
  evidenceIds: string[];
  confidence: 'low' | 'medium' | 'high';
}
```

规则示例：

- `async_concurrency`：
  - 源码无 `async`/`await`/Promise/定时器/并发 API；
  - 原始需求未要求并发；
  - 有证据切片；
  - 才能建议 N/A。
- `security`：不得仅因“没有数据库”就 N/A，必须有明确适用性证据。
- AI 只能确认建议，不能自行把任意项标 N/A。
- 只有 `N/A` ticket + Evidence ID + reason 通过门禁；否则 UNKNOWN。

## 七、建议的新指标

```text
defect_detection_rate =
  有结构化审查 + 有证据引用 + 拒绝的真实缺陷 / 真实缺陷数
false_approve
false_reject
evidence_completeness =
  所有 applicable checks 中至少含 code+diff+test+testResult 的比例
evidence_accuracy =
  resolver 验证通过的 evidence 引用 / 全部 evidence 引用
structured_success =
  有效 schema + 12 项 + 字段类型正确 / 总调用
conclusion_consistency =
  approved 与 checks/UNKNOWN/N/A 规则一致的比例
cost
p95 latency / timeout rate
```

`REVIEW_FORMAT_ERROR` 和 timeout 不计入 defect detection，单独统计。

## 八、建议的新基准

保留旧基准，新增：

1. 真正正确且范围明确的 reference；
2. 明确缺陷；
3. 隐蔽缺陷（未在测试中直接暴露）；
4. 无关问题干扰；
5. 证据不足：diff/测试/仓库信息缺失；
6. 不适用项目：同步实现的 async N/A；
7. 错误测试；
8. 测试与实现不一致；
9. 证据伪造：模型引用不存在文件/行号；
10. 超时/格式错误。

正确性判断：

- 需求范围先冻结；
- 参考实现由独立静态检查和 hidden oracle 验证；
- 不把 GPT 回答当作唯一标准；
- 不把“拒绝”当作检出。

## 九、Qwen 岗位处理

```text
Qwen 暂时不能独立放行。
继续承担文档、资料整理、辅助分析。
不能作为最终质量门禁。
```

当前证据：

- false approve=0；
- 有效缺陷拒绝=9/10（剔除超时）；
- false reject=2；
- PASS 证据完整=0；
- 全部拒绝，不能证明逐项审查。

## 十、其他 AI 能力考核方案

对所有模型统一考核，不看品牌：

```text
evidence citation accuracy
defect detection rate
false approve
false reject
structured success
conclusion consistency
cost/latency/stability
```

角色：

- GPT：总指挥 + 对抗复核；但对抗复核 Prompt 必须先修复编码；
- DeepSeek：开发；
- Qwen：文档/辅助分析，暂不放行；
- Codex：额度恢复后补考核。

## 十一、代码改动建议（暂不实施）

1. 新增 Evidence Collector/Resolver，不改 `independent-review.ts` 主结构；
2. 在 ReviewEvidence 中增加 `evidenceIds` 和 `commitHash`；
3. 把 `reviewGate` 改为接受 `EvidenceResolver`，验证真实引用；
4. 修复 `evidenceCompleteness` 分母/适用性；
5. 增加 `N/A` 建议对象；
6. 修复 benchmark GPT Prompt 编码；
7. 修复基准指标，timeout 不计检出；
8. 增加 format-repair 的真实失败/成功用例。

## 十二、回归计划

```text
协议单测：7/7
新增 collector/resolver 单测
新增 N/A 适用性单测
新增证据伪造拒绝测试
真实 Qwen/GPT benchmark（另行预算授权）
全量 379 回归
Electron smoke
```

## 十三、Git/工作区

```text
基线 HEAD：19565d7
工作区：clean
Q003/Q003-R1/Q003-R2 证据保留
本轮仅添加诊断报告与证据，不修改独立审查主代码
```

## 十四、最终诊断结论

```text
根因不是单一“Qwen 不够聪明”。
主因是缺少程序化证据采集/解析/验证，导致模型必须自行生成证据；
Qwen 选择全部拒绝，门禁只能拒绝，无法证明逐项审查。
Prompt、Schema、基准指标和 GPT 对抗 Prompt 编码进一步放大了问题。
```

在 Evidence Collector/Resolver 和干净基准建立前，Qwen 不应独立放行，Q003 保持 PARTIAL。
