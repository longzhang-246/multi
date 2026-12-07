# P3-10-07 Dashboard 证据

## 真实数据源

- `/api/models`
- `/api/agents/health`
- `/api/queue`
- `/api/orchestrator/runs`
- `/api/qwen/status`
- `/api/gpt/status`

Dashboard 显示：

- Agent PID/processAlive；
- Health；
- heartbeat；
- RunQueue；
- budget gate；
- DAG/并行时间线；
- Handoff/checkpoint；
- Final Reviewer；
- Token/cost/success；
- 保留 ConPTY/审批/日志。

## E2E

```text
11/11
```

证据：

- `docs/evidence/dashboard-test-report.json`
- `docs/evidence/dashboard-visual.png`

未显示：Job alive/dead、2 小时 soak、CPU/内存实时图。
