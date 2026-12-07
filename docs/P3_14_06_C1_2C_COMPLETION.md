# P3-14-06-C1-2C Planner 预算、Usage 幂等与剩余缺口

## 状态

**PARTIAL**

本轮完成：
- Planner 在调用 AI Planner 前执行 CostPolicy 预算检查；
- Planner usage 归属实际 provider/model；
- Usage requestId/attemptId 与持久化去重；
- 未知 usage 继续写 unknown；
- 新增幂等专项测试。

未完成：
- Codex 进程端到端；
- 生产失败 fallback；
- Planner 预算的真实 Orchestrator 集成测试；
- 外部四模型 API 验证。

## Planner 预算

`run()` 的 AI Planner 路径现在：

```text
plannerProvider = aiPlanner.provider || deepseek
plannerModel = aiPlanner.model || provider 默认模型
CostPolicy.canCall(store.state.usage, plannerProvider, plannerModel)
  → 不允许：抛出 Planner budget blocked
  → 允许：BudgetManager.preflightCall
  → aiPlanner.plan()
  → BudgetManager.record({ provider, model, purpose:'ai-planner', usage:lastUsage })
```

保留手动 aiPlanner provider/model，不做自动切换。  
尚未用真实 Orchestrator 的 AI Planner 模式做集成测试。

## Usage 幂等

`ProviderUsage` / `ModelCallRecord` 新增：

```text
requestId
attemptId
```

BudgetManager.record：

- 同 requestId + attemptId 已存在时直接返回已有记录，不再 addUsage；
- 去重依据持久化 Store 中的 usage，不只内存 Set；
- 新 attemptId 独立记录；
- 未知 usage 仍为 unknown；
- 重启后加载历史 usage 仍能去重。

测试覆盖：

```text
同 requestId 上报两次 → 1 条
新 attemptId → 2 条
重载 StateStore 后同 requestId 再报 → 仍 2 条
unknown usage → cost undefined
```

## Codex / Fallback

Codex 未执行：当前 CLI 进程端到端未实现，标 NOT_RUN。  
生产 fallback 未接入：仍只有路由阶段的预算候选选择，缺少执行失败后的重试/切换、最大次数和循环保护。  
因此本轮不能完成 C1 最终验收。

## 测试

成本路由/幂等专项：

```text
# tests 5
# pass 5
# fail 0
```

全量串行：

```text
# tests 191
# pass 191
# fail 0
```

默认并行：

```text
# tests 191
# pass 191
# fail 0
```

默认并行本次通过，但冻结中的 create 超时问题仍存在。

## 文件

- `src/core/orchestrator.ts`
- `src/core/agent-runtime.ts`
- `src/core/budget-manager.ts`
- `src/core/types.ts`
- `tests/cost-routing-integration.test.ts`
- `docs/evidence/c1-2c-serial.txt`
- `docs/evidence/c1-2c-default.txt`

## 未完成

- Codex CLI 进程端到端（参数/退出码/超时/取消/usage）；
- 生产 fallback（可恢复错误分类、最大次数、循环保护、attemptId）；
- Planner 真实 Orchestrator 预算集成测试；
- 外部 DeepSeek/GPT/Codex/Qwen API；
- Dashboard 成本数据一致性浏览器实测。

不进入 C2/C3，不合并 main，C-01 未关闭。
