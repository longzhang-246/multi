# 第三批：反向测试

日期：2026-12-02  
状态：**考试项大多通过；状态机项未完成**

## 考试

| 测试 | 结果 |
|---|---|
| AgentRegistry 直接 PASSED | PASS（拒绝） |
| PlanService.addAgent PASSED | PASS（拒绝） |
| AgentProfileService 无凭证 | PASS（CREDENTIAL_NOT_FOUND） |
| 伪造/篡改签名 | PASS（SIGNATURE_INVALID/BINDING_MISMATCH） |
| 过期 | PASS（EXPIRED） |
| 撤销 | PASS（REVOKED） |
| 更换 Model Version | PASS（绑定不匹配） |
| 只授予对应岗位权限 | PASS |
| 重复消费 | 规则为“可重复验证、强绑定”，非一次性消费 |
| 无 task.execute 执行 | PASS |

## 状态机

| 测试 | 结果 |
|---|---|
| 六对象合法迁移 | PASS（单测） |
| 非法迁移 | PASS（单测） |
| 直接 UPDATE 阻止 | **FAIL：仍可直接写业务表** |
| 并发状态覆盖 | PARTIAL（版本单测） |
| 事务回滚 | PARTIAL（单测） |
| state_registry 与业务表一致 | **FAIL：未接管** |
| 自动恢复不绕过 | **FAIL** |
| 旧 API 不绕过 | **FAIL** |

## 结论

```text
考试反向：大部分 PASS
状态机反向：未通过
```
