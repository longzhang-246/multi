# 运行时模型身份核验

日期：2026-12-02  
状态：**数据库凭证绑定核验 TESTED；Provider 密码学身份 BLOCKED**

## 代码

- `ExamService.assertRuntimeIdentity(taskRunId, identity)`
- `RuntimeExecutor.execute` 在预算预留和 Provider 调用前执行。

流程：

```text
task_run_credentials
→ credential verify（签名/撤销/过期/Agent）
→ 比较 credential.provider/model/version
→ 不匹配 MODEL_IDENTITY_MISMATCH
→ 撤销 CREDENTIAL_REVOKED
→ 通过后才 reserve budget / 调用 runtime
```

`unspecified` 凭证字段视为未绑定，不参与对应字段比较。

## 测试

`runtime-identity.test.ts`：

```text
匹配 → 执行成功
version v2 与凭证 v1 → MODEL_IDENTITY_MISMATCH:version
撤销凭证 → CREDENTIAL_REVOKED
不匹配时 Provider 未被调用
```

## 边界

这证明的是：

```text
平台数据库中的 task_run ↔ 考试凭证 ↔ provider/model/version 绑定一致
```

不能证明：

```text
Provider 服务端真的运行了该模型
```

后者需要 Provider 密码学证明/签名响应，当前无授权，标记 BLOCKED。

## 测试结果

```text
Multi3：53/53 PASS
旧系统：437/437 PASS
```
