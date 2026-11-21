# P3-07-03 Dashboard 升级

## 新增

- 任务 DAG：来自真实 Store tasks + dependencies；
- 并行时间线：来自真实 runs；
- Provider/Agent/状态/依赖；
- Qwen 总指挥卡片；
- 模型 metrics（calls/tokens/cost/success/response）；
- 模型交接历史（Handoff/checkpoint/gitHead/files/tests）；
- 保留现有 Agent 终端入口、审批、日志、ConPTY。

## 真实数据

所有内容来自 `/api/state`、`/api/models`、`/api/qwen/status`、`/api/gpt/status`，不写死。

## 测试

Dashboard E2E：

```text
10/10
dagPanel = true
takeoverTimeline = true
threeAiPanel = true
```

证据：

- `docs/evidence/dashboard-test-report.json`
- `docs/evidence/dashboard-visual.png`

## 未完成

- 完整费用趋势图（Provider 未返回 cost 时保持 unknown）；
- 跨模型并行的精确甘特图缩放；
- Codex 真实任务时间线（Blocked）。
