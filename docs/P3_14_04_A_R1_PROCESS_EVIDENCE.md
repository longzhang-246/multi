# P3-14-04-A-R1 进程与 Provider 证据

## 进程

| Provider | PID | Exit | Duration |
| --- | ---: | ---: | ---: |
| DeepSeek | 14580 | 0 | 934ms |
| Qwen | 32880 | 0 | 4412ms |
| OpenAI | 36776 | 0 | 5515ms |

三个不同 PID，真实进程。

## 文件/测试/commit

| Provider | 文件 | 测试 |
| --- | --- | --- |
| DeepSeek | src/moduleA.js | exit 0 |
| Qwen | src/moduleB.js | exit 0 |
| OpenAI | src/moduleC.js | exit 0 |

每进程独立 commit：

```text
worker: implement formatUpper
worker: implement sumRange
worker: implement isPalindrome
```

真实 Token 记录在 `worker-taskexecutor-parallel.json` 的 stdout。

## 限制

- 进程不是由 WorkerHost/SuspendedLauncher 启动；
- 没有 Supervisor StateStore；
- 无 Consensus/Final/Integrator；
- 不能标记完整主链路。

证据：

- `docs/evidence/worker-taskexecutor-parallel.json`
- `docs/evidence/worker-taskexecutor-parallel.txt`
- `docs/evidence/worker-provider-parallel.json`
