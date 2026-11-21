# P3-08-07 Dashboard 完整控制台

新增/复用：

- 模型实时状态（`/api/models`）；
- Qwen 总指挥状态（`/api/qwen/status`）；
- 任务 DAG（tasks + dependencies）；
- 并行时间线（runs）；
- Agent Health（`/api/agents/health`）；
- Run 队列（`/api/queue`）；
- Handoff/checkpoint 时间线；
- Token/cost/success metrics；
- 保留 ConPTY 终端、审批、日志。

真实数据，不写死。

E2E：

```text
11/11
dagPanel
opsPanel
threeAiPanel
takeoverTimeline
```

截图：

- `docs/evidence/dashboard-visual.png`
- `docs/evidence/dashboard-test-report.json`

## 限制

- 完整费用趋势图未完成（cost unknown）；
- 队列 UI 只展示状态，未提供完整排队操作面板；
- Codex 任务时间线无真实数据。
