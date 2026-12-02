# Batch 2 Closeout 可靠性测试报告

日期：2026-12-02

## TEST-13 Worker 自动恢复

已有：

- 真实 Worker 子进程启动
- 强制 kill
- Lease 过期
- 恢复 READY
- 旧 Fencing 写入拒绝

脚本：`tests/multi3/batch2-crash.test.ts`  
结果：PASS

已新增 AutoRecoveryService.runOnce()，可自动发现过期 Lease 并回收；单测通过。

未完成：

- 自动启动新 Worker
- 从 checkpoint 恢复
- 重试上限/失败状态自动流转

状态：**IN_PROGRESS**

## TEST-14 多项目隔离

脚本：`tests/multi3/closeout-isolation.test.ts`  
结果：PASS

已验证：

- A/B Workbench 返回各自 Plan
- A/B 任务列表不互串
- A/B 群聊消息不互串
- A/B Plan ID 不同

未验证：

- 直接修改 projectId 的 API 越权
- SSE 跨项目推送
- 文件系统跨项目访问
- 成员权限跨项目继承

状态：**IN_PROGRESS**

## TEST-15 Plan/需求审批边界

脚本：`tests/multi3/closeout-boundary.test.ts`  
结果：PASS

已验证：

- 未冻结需求不能 Plan
- 未批准 Plan 不能激活
- 重复审批拒绝
- 错误 hash 审批拒绝
- 新 Plan 版本需新审批
- 未批准任务不能 claim

状态：**TESTED**

## 全量

```text
Multi3：41/41 PASS
旧回归：415/415 PASS
```
