# P3-06-R1 至 R4 整改交付报告

基线：`71f426f`（main，clean）
整改后：见 Git 提交记录

## 1. 根本原因

### Qwen 接手代码失败

真实 Qwen `qwen-max` 响应中，`files[].content` 出现：

- 未转义的换行/反斜杠；
- 字面 `">"` 分隔符；
- 嵌套 JSON 字符串转义错误。

Qwen Provider 旧实现直接 `JSON.parse(content)` 并写文件，导致：

```text
SyntaxError: Invalid or unexpected token
```

代码未通过测试。

### Reviewer 过严

Qwen Reviewer 将 TODO、BOM、格式/命名类问题标成 High/Critical，触发反复 Fixer，达到最大修复循环。

## 2. 修复

### R1 Qwen 代码生成

- Qwen Provider 优先使用 **native `write_files` tool calling**；
- 保留 JSON fallback；
- **写入前执行 JavaScript 语法检查** (`new Function`)；
- 任一文件语法失败 → 不写任何文件，返回 `provider_error`/retryable；
- 文件声明范围检查仍在写入前；
- 真实 usage 仍上报；
- AgentRuntime 的 Handoff Prompt 保留。

### R2 Reviewer 严重性

- 统一 `findings` 严重性；
- TODO/BOM/格式/命名/文档问题自动降为 **Low**；
- 安全/代码注入/密码问题保持 Critical；
- 逻辑/测试/范围问题 High；
- 只有 Critical/High 阻止合并；
- Low/Medium 可以记录而不死循环；
- 保留最大修复次数限制。

### R3 跨模型接管

真实流程：

```text
Qwen Commander
→ DeepSeek Developer
→ 注入 timeout
→ Git checkpoint / diff / usage
→ Handoff
→ Registry 选择 Qwen
→ Qwen 读取 Handoff
→ 在原 worktree 续接
→ Qwen 写入合法代码（工具调用 + 语法检查）
→ 交叉 Reviewer
→ Fixer
→ Tester
→ Integrator
```

结果：

```text
realAi = true
takeovers = 1
mode = cross_model
usage = 8
tasks = 4
integration.passed = true
integration.commit = d1dcf9c91f0e1dd5fe84f2759f76d31e7d555763
```

### R4 真实 80% 上下文续接

使用真实 DeepSeek usage 和真实 250 token 上下文上限：

```text
context actual = 125.6% / 168.8%
handoff 自动生成
continuation task 自动创建
续接任务读取现场并完成
integration.passed = true
integration.commit = f07f0e9e045953ebe8e6567decf81a0705b0877b
```

修复了续接任务的两个真实编排问题：

1. 模型 usage 回调创建的 Pending 续接任务未被 runReviewLoop 调度；
2. 续接任务无依赖且与父任务声明同一文件，被 Scheduler 判冲突；现在 `dependsOn: [parent]`。

同时禁止续接任务再次无限创建续接。

## 3. Qwen 真实预检

```text
HTTP 200
model = qwen-max
content = QWEN_PREFLIGHT_OK
usage = 20 input / 6 output
budgetPreflightPassed = true
budgetEnforced = true
overallPassed = true
```

证据：

- `docs/evidence/qwen-preflight-report.json`
- `docs/P3_06_01_QWEN_PREFLIGHT.md`

## 4. Qwen Commander / Reviewer

真实 Qwen Commander 规划 + DeepSeek 执行 + Qwen 交叉审查：

```text
QWEN_ACCEPTANCE_MODE=review
ok = true
usage = 9
reviews = 8
integration.commit = 2cb99955f20b8f2f3ccf0ee2fce352ddbaed378b
```

证据：

- `docs/evidence/qwen-commander-review-final-report.json`
- `docs/evidence/qwen-commander-review-final-summary.json`

历史失败证据仍保留：

- `qwen-commander-review-failure-report.json`
- `qwen-cross-takeover-report.json`（早期失败）

## 5. 真实模型调用记录

### Qwen

- preflight: qwen-max，20/6；
- commander/planner: actual；
- reviewer: actual；
- cross takeover fixer/developer: actual；
- 费用：Provider 未返回 costUsd 时为 unknown/undefined，不伪造。

### DeepSeek

- preflight historical；
- P2-13 真实闭环 7 次 actual；
- 本次 Qwen 跨模型验收中 DeepSeek Developer/Fixer/Reviewer 均 actual。

所有真实调用均经 BudgetManager；unknown usage 不写 token/cost。

## 6. 修改文件

```text
src/core/providers/qwen-provider.ts
src/core/supervisor/qwen-commander.ts
src/core/supervisor/commander.ts
src/core/model-registry.ts
src/core/orchestrator.ts
src/core/context-manager.ts
src/core/agent-runtime.ts
src/core/types.ts
src/core/providers/index.ts
src/server.ts
src/core/auth.ts
dashboard/*
tests/qwen-provider.test.ts
tests/qwen-commander.test.ts
scripts/qwen-preflight.js
scripts/real-qwen-deepseek-acceptance.js
scripts/real-context-continuation.js
```

## 7. 测试

```text
npm test = 72/72
dashboard = 10/10
visual = 14/14
restart = 12/12
```

真实结果：

```text
Qwen preflight = 真实通过
Qwen Commander review = 真实通过
DeepSeek → Qwen cross takeover = 真实通过
真实 80% context continuation = 真实通过
```

不能标记：

- Codex 真实协作；
- GPT 真实协作；
- 三模型同时执行；
- 三模型交叉复核。

## 8. 未完成

1. Codex 额度未验证；
2. GPT 无 Key；
3. 三模型并行/三方审查；
4. Qwen + Codex 双向接管；
5. OS 进程崩溃/心跳真实注入；
6. 费用数据：Provider 未返回 costUsd，保持 unknown；
7. 完整 Dashboard 费用对比图。

## 9. Git

```text
本次整改提交：见最终 Git log
基线：71f426f
```

工作区与 Key 泄漏检查在提交前执行。
