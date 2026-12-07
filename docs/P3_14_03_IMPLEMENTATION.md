# P3-14-03 六向接管实现

## 修改

- `src/core/failure-handler.ts`
  - `chooseFallback(..., preferred)`；
  - 优先指定目标，再按成功率。

- `src/core/agent-handoff-coordinator.ts`
  - `fallbackPreference`；
  - 捕获 `failedProvider` 后再更新 task；
  - takeover 事件 `from` 使用真正的失败 Provider。

- `src/core/orchestrator.ts`
  - `takeoverPreference`；
  - 修复 state.takeovers.from；
  - 任务 Blocked 标记。

- `src/core/state-machine.ts`
  - `Completed → Blocked` 合法转换。

- `scripts/real-failover-matrix.js`
  - 六向真实接管；
  - 原 Provider 故障注入；
  - 备用 Provider 真实 API；
  - 保存 handoff/checkpoint/takeover/usage。

## 接管继承

- 同一 task/worktree；
- checkpoint Git HEAD；
- 未提交 diff；
- 任务描述；
- tests；
- usage；
- Reviewer 后续读取最终 diff。

## 限制

- 原 Provider 失败是受控注入（timeout），不是真实 429/500/离线；
- 备用 Provider 的真实开发/Review/Final/Integrator 是真实 API；
- GPT 作为备用在 DS→GPT 方向出现 NUL 内容，未通过。
