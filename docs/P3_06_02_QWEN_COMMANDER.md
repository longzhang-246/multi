# P3-06-02 Qwen Commander 状态（R1-R4 后）

## 实现

- `src/core/providers/qwen-provider.ts`
- `src/core/supervisor/qwen-commander.ts`
- `src/core/supervisor/commander.ts`
- Qwen 已注册 ProviderKind / ModelRegistry / provider factory / `/api/models` / `/api/qwen/status` / Dashboard。
- Qwen 通过现有 Orchestrator 的 `aiPlanner` / `aiReviewer` 工作，不绕过 Scheduler、AgentRuntime、BudgetManager、ReviewGate、Integrator。
- 默认 `MDC_COMMANDER_PROVIDER=qwen`。

## 真实结果

### Qwen 预检

```text
HTTP 200, qwen-max, usage 20/6, budget pass
```

### Qwen Commander Review

```text
ok = true
usage = 9
reviews = 8
integration.commit = 2cb99955f20b8f2f3ccf0ee2fce352ddbaed378b
```

### 跨模型接管

```text
DeepSeek Developer → timeout → Handoff → Qwen → test/integration
mode = cross_model
ok = true
usage = 8
integration.commit = d1dcf9c91f0e1dd5fe84f2759f76d31e7d555763
```

### 真实 80% 上下文续接

```text
context actual 125.6% / 168.8%
continuation task completed
integration.commit = f07f0e9e045953ebe8e6567decf81a0705b0877b
```

## 历史失败

整改前 Qwen 曾：

- 生成含 `">"`/非法转义的代码，测试失败；
- Reviewer 对 TODO/BOM 过严，达到最大修复次数。

失败证据保留：

- `docs/evidence/qwen-cross-takeover-report.json`
- `docs/evidence/qwen-commander-review-failure-report.json`

## 未完成

- Codex 额度未验证；
- GPT 无 Key；
- 三模型并行/三模型交叉；
- Qwen + Codex 接管；
- 真实费用（Provider 未返回 costUsd，保持 unknown）。
