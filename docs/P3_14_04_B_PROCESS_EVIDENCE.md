# P3-14-04-B 进程与 Provider 证据

## 三 Worker

| Provider | Worker PID | 状态 |
| --- | ---: | --- |
| DeepSeek | 31768 | Completed |
| Qwen | 20340 | Completed |
| OpenAI | 19748 | Completed |

时间重叠，独立 Worktree，独立 Token，真实测试。

## 完整结果

```text
ok = true
final = true
commit = 0e220ecb6d9aa806a58a6c27d76eaededb8d2dd6
```

- 三模型 Review；
- Consensus；
- Final；
- Integrator。

证据：

- `docs/evidence/worker-taskexecutor-orchestrator-summary.json`
- `docs/evidence/worker-taskexecutor-orchestrator-report.json`
- `docs/evidence/worker-taskexecutor-orchestrator.txt`
- `runs/three-worker-taskexecutor/artifacts/*/worker.log`

## 进程

Job Object 仍是 `managed` 字段，未用 `IsProcessInJob` 独立验证。  
因此 OS Job 状态 **UNVERIFIED**。
