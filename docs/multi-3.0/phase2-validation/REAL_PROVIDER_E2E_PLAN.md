# T11 真实 AI Provider 联动测试准备

日期：2026-12-02  
状态：**BLOCKED（未获付费调用授权）**

## 已有可复用能力

```text
provider-runtime.ts   统一 Provider 适配器
runtime.ts            RuntimeExecutor 超时/结果
worker.ts             WorkerEngine
e2e.test.ts           流程 E2E（Scripted/FileWriting，不是真实 AI）
```

测试：

```text
node dist/tests/multi3/provider-runtime.test.js PASS
node dist/tests/multi3/e2e.test.js PASS
```

## 真实 E2E 计划

| 阶段 | Provider | 预期产物 |
|---|---|---|
| 需求理解 | GPT/DeepSeek | 需求清单、风险 |
| 计划生成 | GPT/Qwen | Plan + DAG |
| 开发 | DeepSeek/Codex | 文件/提交 |
| 独立审查 | 非开发者模型 | review findings |
| 测试 | tester | 测试日志 |
| 修复 | 开发者 | 二次提交 |
| 交付 | scanner | manifest + SHA |

## 必须记录

- provider / model
- requestId
- input/output 摘要
- 耗时
- usage/cost
- task/run 记录
- 失败原因

## 授权前置

```text
M3_E2E_PROVIDER=deepseek|openai|qwen|codex
M3_E2E_MODEL=...
M3_E2E_API_KEY=...
M3_E2E_MAX_USD=...
M3_E2E_CONFIRM=YES
```

未设置以上变量时，脚本只做前置检查并退出 `BLOCKED`，不发起付费请求。

## 前置检查结果

```text
node real-provider-e2e.template.js
status=BLOCKED
exit=2
missing all M3_E2E_* vars
```

原始日志：`logs/real-provider-preflight.log`

## 未完成

1. 没有真实付费授权。
2. 没有真实 Provider 凭据。
3. 没有把 3.0 Worker 与真实 Provider 的上下文打通。
4. 没有费用/额度上限的运行时执行记录。
5. 没有真实 AI 的端到端产物。

## 结论

```text
框架：已有
真实调用：BLOCKED
Scripted 测试：不能算真实 AI 验收
```
