# P3-05-08 结构化 Reviewer

## 1. 数据结构

`Review` 现在支持：

- `findings[]`：
  - severity: Critical / High / Medium / Low
  - file
  - line
  - issueType
  - explanation
  - suggestedFix
- `reviewerProvider`
- `reviewerModel`
- `reviewMode: single_model | cross_model`
- `approved`
- `testPassed`
- `changedFiles`

`toReviewFindings()` 将既有 `file:line: message` 规范化为 findings；security/密码/eval 为 Critical，测试失败/功能回归为 High，格式/TODO 为 Low。

## 2. Gate

- Critical/High 不允许合并：Review 不通过时 `approved=false`，生成 Fixer；
- Fixer 后重新 Review + Test；
- 达到最大修复次数时创建 `review_repair_limit` 人工审批（high risk）。

## 3. 真实证据

真实 DeepSeek 验收中：

```text
findings = 7
Critical = 5
High = 1
AI Reviewer = 3
```

AI Reviewer findings 包含：

- 硬编码密码（Critical/security）；
- eval 注入（Critical/security）；
- 非字母数字过滤缺失（High/logic）；
- 范围外改动（High/scope）。

证据：`docs/evidence/real-deepseek-acceptance-report.json`

## 4. 边界

- AI 模型仍主要返回 issues 字符串，`findings` 由规范化和模型可选字段生成；
- 真实跨模型 Reviewer（Codex）仍 Blocked。
