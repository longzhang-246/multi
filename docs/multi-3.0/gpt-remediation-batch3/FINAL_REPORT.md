# 第三批整改最终报告

日期：2026-12-02  
分支：`feature/multi-3.0`  
起始：`c5950d0`  
状态：**未完成，不能进入真实 AI 项目考试**

## 结论

```text
P0-02：接近完成，A-04 未通过
P1-01：未通过
旧 API：未接管
COMPLETED：0
```

## 已完成

- `AgentProfileService.save()` 只接受可信 credentialId。
- 不再接受调用方 Provider/Model/Role/Score/PASSED。
- 凭证绑定/签名/过期/撤销/模型版本检查。
- 考试通过只授予对应岗位权限。
- 直接注册 PASSED 和 PlanService.addAgent PASSED 都拒绝。
- 测试夹具全部改走 ExamService。

## 未完成

- claim 仍可在没有 agent_profiles 时回退 agents.permissions_json。
- 换 Provider/Model/Version 不自动重考。
- 凭证重复消费规则是“可重复验证 + 强绑定”，不是一次性消耗。
- 六对象业务表仍由各自服务直接 UPDATE。
- state_registry 与业务表不一致。
- 旧 API/Worker/自动恢复未统一。
- 旧系统迁移/回滚未新增验证。

## 测试

```text
Multi3：43/43 PASS
旧系统：436/436 PASS（第二次全量）
```

首次全量有 1 个多 Worker 时序失败，单项复现通过；失败日志保留。

## 判断

```text
不能宣布 P0-02 全部通过
不能宣布 P1-01 通过
不得发布 MSI
不得合并主分支
```
