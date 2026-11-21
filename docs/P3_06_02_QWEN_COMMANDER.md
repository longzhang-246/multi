# P3-06-02 Qwen Commander 实施状态

## 实现

- `src/core/providers/qwen-provider.ts`
- `src/core/supervisor/qwen-commander.ts`
- `src/core/supervisor/commander.ts`
- Qwen 已加入 `ProviderKind`、ModelRegistry、provider factory、Server health、`/api/models`、Dashboard。
- Qwen 通过现有 Orchestrator 的 `aiPlanner` / `aiReviewer` 接口工作；
- Qwen 不直接写生产文件，不绕过 Scheduler/AgentRuntime/Budget/ReviewGate/Integrator；
- Qwen 调用使用真实 Qwen API 和 usage；
- Qwen Commander plan 生成的 tasks 仍由 ExecutionRouter 分配 Provider；
- server 默认 `MDC_COMMANDER_PROVIDER=qwen`。

## 真实 Qwen 规划

真实运行中 Qwen Planner 已生成任务计划，usage：

```text
qwen / qwen-max / ai-planner / actual
```

任务被 DeepSeek Developer 执行，Qwen 进行独立 Review。

## 真实失败

### 1. Qwen Reviewer 过严

真实 `QWEN_ACCEPTANCE_MODE=review` 运行：

```text
ok = false
blockedReason = Review/Fix 达到上限或无法通过
qwen AI reviews = 6
```

Qwen Reviewer 对 TODO、BOM、格式等低风险问题也给出了阻止性结果，导致修复循环达到上限。

证据：

- `docs/evidence/qwen-commander-review-failure-report.json`
- `docs/evidence/qwen-commander-review-failure-summary.json`

### 2. Qwen 接手代码失败

`QWEN_ACCEPTANCE_MODE=takeover` 中：

- DeepSeek Developer 真实 timeout；
- 跨模型切换 DeepSeek → Qwen 真实发生（`cross_model`）；
- Handoff/checkpoint/diff/usage 已生成；
- Qwen 接手后返回了含非法分隔符的代码；
- 测试失败，任务未完成。

证据：

- `docs/evidence/qwen-cross-takeover-report.json`
- `docs/evidence/qwen-cross-takeover-summary.json`

明确区分：

```text
跨模型接管控制流：已发生
Qwen 接手代码：失败
测试：失败
最终任务：未通过
```

不能标记 Qwen 跨模型接管真实通过。

## 单测

- `tests/qwen-provider.test.ts`：3 pass；
- `tests/qwen-commander.test.ts`：2 pass；
- 全部 69/69 单元测试通过。

## 结论

Qwen Provider 和 Commander 接口已实现并接入现有架构；真实 Qwen Planner/Reviewer 调用已发生。

但 Qwen Commander 完整开发闭环、Qwen 接手代码、异模型接管最终完成仍未通过，必须保持失败/Blocked 状态。
