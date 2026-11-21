# P3-14-04-A 进程证据

## 三个真实 Worker

| Worker | Host PID | Worker PID | Job |
| --- | ---: | ---: | --- |
| deepseek | 36372 | 36104 | managed* |
| qwen | 14972 | 37628 | managed* |
| openai | 30780 | 30192 | managed* |

- 3/3 distinct worker PIDs；
- 3/3 distinct host PIDs；
- 真实时间重叠（同一 startedAt 窗口）；
- 独立 heartbeat。

## 真实文件/测试/commit

| Task | 文件 | 测试 | Commit |
| --- | --- | --- | --- |
| deepseek | src/moduleA.js | exit 0 | 5322e41 |
| qwen | src/moduleB.js | exit 0 | 291b79a |
| openai | src/moduleC.js | exit 0 | ad308aa |

## Token

```text
deepseek 197 / 68
qwen     507 / 128
openai   220 / 253
```

证据：

- `docs/evidence/worker-provider-parallel.json`
- `docs/evidence/worker-provider-parallel.txt`
- 每个 Worktree 的 `worker.log`

## 限制

`jobStatus=managed` 来自 launcher 内部字段，未通过 `IsProcessInJob` 独立验证。不能声称 OS Job 已验证。
