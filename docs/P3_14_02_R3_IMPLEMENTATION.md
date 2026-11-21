# P3-14-02-R3 Consensus 生产接入实现

## 修改文件

- `src/core/orchestrator.ts`
  - `reviewConsensus?: boolean`
  - `consensusReviewers?: ProviderKind[]`
  - `MDC_REVIEW_CONSENSUS=enabled`
  - Consensus 分支：三 Reviewer 独立调用、记录 raw/findings/approved、统一决议；
  - Reviewer 故障记录为 Blocked；
  - `taskBlocked` 继续处理其他任务。

- `src/core/review-consensus.ts`
  - 已有安全决议规则；
  - 任一 error/Critical/High/未批准 → Blocked；
  - 全部批准才通过。

- `scripts/real-consensus-orchestrator.js`
  - 生产 Consensus 真实验收；
  - positive / password / timeout / invalid / conflict / parallel 模式。

## 证据记录

每个 Reviewer：

- provider/model；
- approved；
- findings/severity；
- rawResponsePath；
- parseError/repairAttempts；
- usage。

Consensus 记录：

- `review_consensus` 事件；
- `reviewerAgentId=consensus`；
- approved/blocked/reason；
- 汇总 findings。

## Final / Integrator

- Consensus 未通过 → `runReviewLoop` 返回 false；
- 不进入 Final 正常路径；
- 若达到修复上限，执行 Final Audit，但 Final 不能覆盖 Consensus；
- Integrator 只在 Review + Final 通过后执行。

## 默认回滚

```text
删除 MDC_REVIEW_CONSENSUS 或设为 inprocess
→ 旧单 Reviewer 路径
```

未修改 Qwen Commander。

## 已知限制

- 并行任务中任务 2 可以完成自身 Review，但全局 Integrator 仍因任务 1 阻止而不集成；
- 未实现 per-leaf 安全部分集成；
- 生产 Consensus 未与 Codex 组合（quota unknown）。
