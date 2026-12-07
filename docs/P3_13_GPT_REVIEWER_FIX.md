# P3-13 GPT Reviewer 稳定性整改

## 根因

B 路径真实失败：

```text
GPT 响应缺少 content
```

原始响应显示：

```text
finish_reason = length
completion_tokens = 256
reasoning_tokens = 256
content = ""
```

原因：

1. GPT Reviewer 使用了 256 max_completion_tokens；
2. `gpt-6.2-sol` 的 reasoning tokens 消耗完预算，未产生 content；
3. Provider 只抛通用错误，没有保留 choices/finish_reason/refusal；
4. Reviewer 没有针对空 content 的有限重试和错误分类。

## 修复

- `OpenAiGptProvider` 增加 `GptResponseError`：
  - HTTP status；
  - raw response；
  - finish_reason；
  - refusal；
  - classification: truncated/refused/no_choices/empty_content/invalid_json。
- GPT Reviewer：
  - 默认 review max output 1024；
  - 空 content/截断时有限重试 1 次；
  - 原始响应保留；
  - 仍失败则抛出 ReviewOutputError，Final 阻止合并。
- Orchestrator 已保存 raw response 路径。
- 未降低 Critical/High 标准。

## B 路径真实结果

```text
Qwen Developer → GPT Reviewer → GPT Final Reviewer → Integrator
ok = true
commit = 16cc35edf61741079f04b42e508c8e834ce54dfc
finalReview.passed = true
```

Token：

```text
Qwen planner: 321 / 374
Qwen worker:  564 / 109
GPT reviewer: 291 / 233
GPT final:    320 / 185
```

证据：

- `docs/evidence/qwen-developer-gpt-reviewer-report.json`
- `docs/evidence/qwen-developer-gpt-reviewer-summary.json`

## GPT Fixer

真实执行：

```text
Qwen Developer 注入硬编码密码
→ GPT Reviewer 发现
→ GPT Fixer 执行
→ Qwen Final Reviewer 仍发现残留密码
→ 合并被正确阻止
```

固定结果：**FAILED**（Fixer 未清除 Critical）。

保留证据：

- `docs/evidence/gpt-fixer-failed-report.json`
- `docs/evidence/gpt-fixer-failed-summary.json`

## 安全负例

GPT Reviewer 真实有害 diff 已识别：

```text
severity = High
issueType = security
硬编码密码
```

未修改严重性规则。

## 未完成

- GPT Fixer 成功闭环未完成；
- GPT Final Reviewer 仅在 B 路径上通过一次；
- 三模型并行/接管未运行；
- Worker 化未运行；
- 2h soak 未运行。
