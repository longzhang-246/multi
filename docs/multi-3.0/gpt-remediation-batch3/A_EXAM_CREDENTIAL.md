# 第三批：可信考试与 AgentProfileService 封闭

日期：2026-12-02  
状态：**A-01/A-02/A-03/A-05 大部分 TESTED；A-04 未完成**

## 已修复

`src/core/multi3/agent-profiles.ts`

`AgentProfileService.save()` 现在只接受：

```text
agentId
credentialId
reason?
```

不再接受调用方传入 Provider/Model/Role/Score/PASSED。

流程：

```text
ExamService.verify(credentialId, {agentId})
→ 从凭证读取 provider/model/version/role/score
→ score < 80 拒绝
→ role 必须有对应 ROLE_PERMISSIONS
→ 写入 agent_profiles
→ 只授予该 role 的权限
→ 写历史 + 审计
```

测试：`agent-profiles.test.ts`

```text
合法凭证 → developer 权限
伪造 credentialId → CREDENTIAL_NOT_FOUND
reviewer 凭证 → 只给 review.execute，不给 task.execute
Model Version 绑定不匹配 → CREDENTIAL_BINDING_MISMATCH
历史 2 条
```

## 凭证重复消费规则

本实现定义为：

```text
凭证是可重复验证的能力证明，不是一次性令牌。
同一 credentialId 只能绑定一个 Agent/Provider/Model/Version/Role。
不同 Agent 或不同 Model 不能复用同一凭证。
凭证被撤销/过期后，所有后续验证拒绝。
```

未实现“同一凭证只能签发一次 Profile”的独立消费记录；当前靠 `agent_profiles` 覆盖与历史记录，不是一次性消费。

## A-04 未完成

- claim 不强制要求 `agent_profiles` 存在；没有档案时仍可回退 agents.permissions_json。
- 换 Provider/Model/Version 后，不会自动让旧档案失效并要求重考。
- 权限重大变化触发的重考未实现。

## 结论

```text
直接写 PASSED：已封死
直接给角色权限：已封死
A-04：IN_PROGRESS
P0-02：接近完成，但未全部通过
```
