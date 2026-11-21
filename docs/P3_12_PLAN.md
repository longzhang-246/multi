# P3-12 实施计划与 DAG

## 依赖 DAG

```text
P3-12-00 审计
  → P3-12-01 GPT 预检
  → P3-12-02 GPT Provider/Developer
  → P3-12-03 GPT Reviewer
      → P3-12-08 GPT Orchestrator E2E
      → P3-12-09 三模型交叉审查
      → P3-12-10 三模型并行
      → P3-12-11 三模型接管
  → P3-12-06 Dashboard 指标
  → P3-12-07 三模型并行真实验收
```

Worker 独立进程化（P3-11 后续）作为并行工作流，不阻塞 GPT Provider，但阻塞“真实 Worker 进程 kill”验收。

## 预算/隔离/回滚

- 使用隔离 `runs/real-gpt-*` 和 `test-projects/gpt-acceptance`；
- 不修改正式项目；
- `MDC_TASK_EXECUTOR=extracted` 用于 GPT E2E；
- legacy 仍可回滚；
- GPT dailyCostUsd=5，dailyCalls=100；
- Qwen Commander 不变；
- Codex quota unknown 不自动选择。

## 状态

- P3-12-08 REAL_PASS；
- P3-12-09 C REAL_PASS，B FAILED，A 已有真实证据；
- P3-12-10/11 NOT_RUN；
- P3-12-06 TEST_PASS/真实状态已显示；
- Worker 化 PARTIAL。
