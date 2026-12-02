# 考试凭证一次性消费

日期：2026-12-02  
状态：**TESTED**

## 修改

`exam_credentials` 增加：

```text
consumed_at
consumed_by
```

`ExamService.consume(credentialId, agentId, binding)`：

1. `verify` 凭证签名、过期、撤销、Agent/Provider/Model/Version/Role 绑定。
2. 原子 `UPDATE ... WHERE consumed_at IS NULL`。
3. 影响行数不是 1 → `CREDENTIAL_ALREADY_CONSUMED`。
4. 写审计 `EXAM_CREDENTIAL_CONSUMED`。

`AgentProfileService.save` 不再用 agent_profile_history 去重，而是调用 `ExamService.consume`。

## 测试

`exam-credentials.test.ts`：

```text
合法消费成功
同 credential 第二次消费 → CREDENTIAL_ALREADY_CONSUMED
consumed_by = a
Model Version 绑定错误仍拒绝
```

`agent-profiles.test.ts` 原有二次 save 拒绝继续通过。

## 未完成

- 凭证消费后不自动吊销；需要显式 revoke。
- 没有独立的“消费历史”表，只有当前 consumed_at/by。
- 运行时仍只校验 activeCredential，未核验 Provider 返回模型密码学身份。

## 测试结果

```text
Multi3：52/52 PASS
旧回归：本次全量在 34 项后挂起，未计为通过；上一轮 436/436 历史通过
```

## 结论

```text
一次性消费：TESTED
运行时模型身份核验：未完成
P0-02：PARTIAL
```
