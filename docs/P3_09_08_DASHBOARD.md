# P3-09-08 Dashboard 生产健康面板

新增/展示：

- Agent PID/processAlive/jobStatus(unknown)；
- Agent Health 状态；
- heartbeatAge；
- RunQueue queued/active/max；
- budget gate PAUSED/OPEN；
- 任务 DAG；
- 并行时间线；
- Handoff/checkpoint；
- Final Reviewer 状态；
- Token/cost/success；
- 保留 ConPTY/审批/日志。

真实 E2E：

```text
dashboard = 11/11
```

证据：

- `docs/evidence/dashboard-visual.png`
- `docs/evidence/dashboard-test-report.json`

未完成：

- Job 实际 alive/dead（当前 unknown）；
- 最后输出时间；
- 压力测试统计；
- Supervisor 恢复记录。
