# P3-07-02 多模型交叉审查

## 实现

复用 ReviewGate + Orchestrator Reviewer 选择：

- `reviewerForTask()` 排除 Developer Provider；
- DeepSeek Developer → Qwen Reviewer；
- Qwen Developer → DeepSeek Reviewer；
- Reviewer 读取真实 `git diff`；
- 输出 `Review.findings`：
  - severity
  - file
  - line
  - issueType
  - explanation
  - suggestedFix
  - reviewerProvider/model
  - reviewMode

## 真实双模型并行中的交叉审查

```text
DeepSeek Developer (src/slug.js) → Qwen Reviewer
Qwen Developer (src/math.js)     → DeepSeek Reviewer
```

结果：

```text
reviewMode = cross_model
approved = true
```

证据：`docs/evidence/qwen-deepseek-parallel-summary.json`

## Fixer 闭环

独立真实验收 `qwen-commander-review-final`：

```text
ok = true
reviews = 8
usage = 9
integration.commit = 2cb99955f20b8f2f3ccf0ee2fce352ddbaed378b
```

包含真实 Review 不通过 → Fixer → 重新 Review/Test。

早期 Reviewer 过严证据保留：

- `qwen-commander-review-failure-report.json`
- `qwen-commander-review-failure-summary.json`

## 严重性策略

- Critical：阻止合并；
- High：必须修复或人工审批；
- Medium：记录；
- Low：警告。

TODO/BOM/格式/命名由 QwenCommander 校准为 Low；安全/eval/密码保持 Critical。

达到最大修复次数创建 `review_repair_limit` 人工审批。

## 结论

P3-07-02 真实双向交叉审查 **通过**；Fixer 闭环已在真实 Qwen Commander 运行中通过。

Codex Reviewer 未真实运行，保持 Blocked。
