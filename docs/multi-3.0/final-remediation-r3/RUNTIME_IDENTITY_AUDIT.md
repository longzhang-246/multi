# 运行时身份审计（e957158）

## 强制规则

```text
缺 task_run_credentials → RUN_IDENTITY_REQUIRED
Provider 缺失/unspecified → MODEL_IDENTITY_REQUIRED
Model 缺失/unspecified → MODEL_IDENTITY_REQUIRED
Model Version 缺失/unspecified → MODEL_IDENTITY_REQUIRED
考试凭证 provider/model/version unspecified → EXAM_CREDENTIAL_INVALID
凭证与运行时不一致 → MODEL_IDENTITY_MISMATCH
凭证撤销/过期 → CREDENTIAL_REVOKED / CREDENTIAL_EXPIRED
```

## 身份来源分级

```text
LOCAL_CONFIG       本地配置声明（仅此不能宣称密码学认证）
PROVIDER_API       Provider 返回（仍非密码学证明）
CRYPTOGRAPHIC      Provider 密码学身份证明（当前 Provider 均未提供）
```

当前真实 Provider 没有密码学模型身份证明；报告不宣称已完成密码学模型认证。`ProviderAgentRuntime` 强制显式 model/modelVersion，不再使用 `provider-default`。

## 入口

```text
Production WorkerCLI → WorkerEngine → RuntimeExecutor → assertRuntimeIdentity
ProviderAgentRuntime 构造要求 model + modelVersion，缺省不可用
ScriptedRuntime 仅机制测试，无网络能力，不冒充真实 AI
```

## 反向测试

```text
runtime-identity.test.ts：缺失凭证、缺版本、缺模型、unspecified、provider 不匹配、版本不匹配、撤销
pricing.test.ts：真实 provider 名称必须绑定考试凭证
provider-runtime.test.ts：显式 model/version
```

## 未完成

- Provider 密码学身份证明：外部 BLOCKED。
- 真实付费 Provider 联考：BLOCKED。
