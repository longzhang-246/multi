# A 组：可信考试入口与权限签发

日期：2026-12-02  
状态：**A-01/A-02/A-03/A-05 TESTED；A-04 IN_PROGRESS**

## A-01 禁止直接 PASSED

修改：

```text
src/core/multi3/agents.ts
src/core/multi3/plans.ts
```

`AgentRegistry.register()` 和 `PlanService.addAgent()` 收到 `examStatus: 'PASSED'` 直接抛：

```text
DIRECT_PASSED_FORBIDDEN:USE_EXAM_SERVICE
```

测试：`p0-gates.test.ts`。

## A-02 考试凭证

新增表：

```text
exam_credentials
```

`ExamService.record()` 在通过考试后签发凭证，绑定：

- Agent ID
- Provider
- Model
- Model Version
- Role/Scope
- Score
- 签发时间
- 有效期
- 唯一 credentialId
- HMAC-SHA256 签名

`ExamService.verify()` 校验签名、过期、撤销和以上绑定。  
`ExamService.revoke()` 撤销。

测试：`exam-credentials.test.ts`：

```text
合法凭证 verify PASS
Model Version 改动 → BINDING_MISMATCH
数据库篡改签名 → SIGNATURE_INVALID
撤销 → REVOKED
过期 → EXPIRED
```

## A-03 岗位权限

`ExamService.record()` 只写入该岗位的 `ROLE_PERMISSIONS`，不再保留注册时默认权限。

副作用：测试夹具改为“PENDING 注册 + ExamService.record”。

## A-04 重考

未完成：

- claim 不检查凭证是否仍匹配当前 Provider/Model/Version。
- 模型版本变化不会自动要求重考。
- 权限重大变化没有重考触发器。
- 凭证重复消费未实现（目前凭证是能力证明，不是一次性令牌）。

## A-05 反向测试

通过：

- 直接注册 PASSED 拒绝。
- Model Version 改动拒绝。
- 签名篡改拒绝。
- 过期/撤销拒绝。
- 合法考试只授予对应岗位权限。
- 无 task.execute 拒绝执行。

未覆盖：

- 修改 Agent ID/credentialId 的独立测试。
- 重复消费凭证。

## 结论

```text
A-01/A-02/A-03：TESTED
A-04：IN_PROGRESS
A-05：大部分 TESTED
P0-02 仍未全部完成
```
