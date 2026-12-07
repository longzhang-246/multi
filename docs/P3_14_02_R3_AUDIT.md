# P3-14-02-R3 Consensus 生产架构审计

## 基线

```text
HEAD = 0dd2e4d
branch = p3-14-02-r3
```

## 现有安全链路

```text
Scheduler
→ deterministic ReviewGate
→ single AI Reviewer
→ Fixer / 二次 Review
→ Final Reviewer
→ Integrator
```

问题：

- `review-consensus.ts` 只是纯函数；
- Orchestrator 仍然只调用一个 `reviewerForTask`；
- Final Reviewer 只看单个 AI Review，没有 Consensus 记录；
- Parallel 任务中一个 Review 失败会提前返回，另一个任务可能未被审查。

## Consensus 接入位置

放在：

```text
deterministic ReviewGate 之后
Final Reviewer 之前
```

原因：

- 保留确定性安全 Gate；
- 三个 AI Reviewer 读取同一个最终 Git diff；
- Consensus 只能收紧、不能放宽；
- Final Reviewer 在 Consensus 通过后才执行；
- Integrator 仍必须通过 ReviewGate/Final。

## 开关

```text
MDC_REVIEW_CONSENSUS=enabled
```

默认未设置时仍走旧单 Reviewer 路径。

## 失败规则

- Reviewer 超时/异常/非法 JSON/缺响应 → Blocked；
- 任一 Critical/High → Blocked；
- 任一 Reviewer 不批准 → Blocked；
- 不做多数投票；
- Final Reviewer 不覆盖 Consensus；
- Integrator 不绕过 ReviewGate。

## 并行隔离

`runReviewLoop` 改为记录 `taskBlocked` 后继续处理其他已完成任务；一个任务被 Blocked 不会立即中断其他任务的 Review。

但当前全局 Integrator 仍要求所有 leaf 任务通过，因此任务 2 可完成审查，但全局集成会因任务 1 阻止。
