# P3-07-04 Codex 接入准备审计

## 已具备

- `src/core/providers/codex.ts`
  - CLI 查找、`--version`、`login status`；
  - `codex exec --ephemeral --json --sandbox workspace-write`；
  - 真实 quota/auth 错误解析；
  - usage 事件上报（有则 actual，无则 unknown）。
- `src/core/codex-reviewer.ts`
  - `codex exec --sandbox read-only` 审查；
  - 独立 Reviewer 接口。
- ModelRegistry 已注册 Codex，capabilities 全角色；
- ExecutionRouter 可指定 Codex；
- AgentRuntime 使用独立 worktree；
- BudgetManager 覆盖执行调用；Codex Reviewer usage 可 unknown；
- Handoff/接管接口按 Provider 字段工作。

## 当前真实状态

```text
Codex 登录 = true
Codex quota = unknown
```

ModelRegistry 的自动候选要求 `quota=ok`，因此 Codex 当前**不会**被自动选中。这是正确行为，不是静默忽略。

指定 Codex 时，由于 quota unknown，Router 会明确报错，不静默切换。

## 未验证

- 真实 Codex Developer；
- 真实 Codex Reviewer；
- Codex 跨模型接管；
- Codex 真实 usage/cost；
- Codex 与 Qwen/DeepSeek 三模型并行。

## 接入条件

1. Codex 额度恢复；
2. 真实 Codex 最小调用成功；
3. ModelRegistry quota 更新为 ok；
4. 执行 P3-07 Codex 专项验收；
5. 才能标记真实 Codex 通过。

当前结论：**Codex 接入准备完成，真实验收 Blocked。**
