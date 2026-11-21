# P3-08-03 双向跨模型接管

复用：

- FailureHandler；
- AgentHandoffCoordinator；
- ModelRegistry；
- ExecutionRouter；
- ContextManager。

## DeepSeek → Qwen

真实已通过：

```text
mode = cross_model
usage = 8
integration.commit = d1dcf9c91f0e1dd5fe84f2759f76d31e7d555763
```

## Qwen → DeepSeek

真实已通过：

```text
mode = cross_model
usage = 6
integration.commit = 1fff134b6c9d68a3c7e34a91a30f2ee996ff9d61
```

故障注入：

- Qwen Worker 写部分代码后 timeout；
- checkpoint/diff/usage；
- Handoff；
- Router 选择 DeepSeek；
- DeepSeek 读取 Handoff 续接；
- 测试/集成通过。

证据：

- `docs/evidence/qwen-to-deepseek-takeover-report.json`
- `docs/evidence/qwen-to-deepseek-takeover-summary.json`

## 未验证

- Codex 方向：Blocked（quota unknown）；
- OS 进程崩溃/心跳真实接管：未做；
- 同模型 retry 与跨模型切换已严格区分。
