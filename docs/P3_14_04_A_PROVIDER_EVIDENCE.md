# P3-14-04-A Provider 证据

## 真实 API

每个 Worker 使用各自 Provider：

```text
DeepSeekProvider
QwenProvider
OpenAiProvider
```

请求/文件写入日志：

- `runs/worker-provider-parallel/artifacts/*/worker.log`
- Provider 原始响应 artifact（由 Provider 写入 artifactDir）

## 文件内容

- moduleA: formatUpper 实现；
- moduleB: sumRange 实现；
- moduleC: isPalindrome 实现。

## 测试

三个 Worker 分别执行：

```text
node --test tests/moduleA.test.js
node --test tests/moduleB.test.js
node --test tests/moduleC.test.js
```

全部 exit 0。

## 未完成

- TaskExecutor 未在 Worker 内；
- Supervisor StateStore 未单写 Worker 结果；
- Consensus/Final/Integrator 未执行；
- Worker 崩溃/取消/重启未用真实 Provider 验收。
