# T03 需求基线与 Plan 系统专项验证

日期：2026-12-02  
结论：**核心机制通过隔离测试，UI/真实聊天路径未完整验证**

## 代码

```text
src/core/multi3/requirements.ts
src/core/multi3/plans.ts
src/core/multi3/approvals.ts
src/core/multi3/schema.ts
```

## 数据库

```text
requirements
requirement_versions
requirement_change_requests
plans
plan_versions
plan_tasks
plan_approvals
boss_approvals
```

## 测试命令与结果

```text
node dist/tests/multi3/requirements.test.js   PASS
node dist/tests/multi3/core.test.js           PASS
node dist/tests/multi3/lifecycle.test.js      PASS
```

日志：

```text
logs/multi3/requirements.test.log
logs/multi3/core.test.log
logs/multi3/lifecycle.test.log
```

## 已验证

- 原始需求保存在 `requirements.original_text`。
- 需求冻结必须消费 BOSS 审批：`REQUIREMENT_FREEZE` + target hash。
- 冻结后直接 UPDATE/DELETE `requirement_versions` 被拒绝。
- 变更必须创建 `requirement_change_requests`。
- 变更批准后：旧版本 `SUPERSEDED`，新版本 `FROZEN`。
- 变更拒绝不产生新版本。
- Plan 快照包含任务、依赖、负责人、验收、预期交付物。
- 已批准 Plan 的任务/依赖/交付物 INSERT/UPDATE/DELETE 被拒绝。
- Plan 激活必须有匹配 hash 的审批记录。
- 错误签名/错误 hash/重复审批被拒绝。
- 旧 Plan 版本保留，不能直接改写。

## 未完成/未验证

1. 没有真实聊天入口把“聊天改需求”走到 `change_request`；只验证了服务层约束。
2. 没有 UI 证明 BOSS 在界面上确认需求和 Plan。
3. 没有真实 AI 大脑生成 Plan 的端到端测试。
4. 旧 Plan 的归档/查询 UI 未做。
5. 审批撤销只做了会话撤销，没有完整审批撤销产品流程。

## 重点问题回答

**冻结后的需求能否被后续聊天偷偷改变？**

代码层不能：聊天服务不修改需求；需求冻结与变更都要审批。  
但真实聊天 UI 到该服务的路径未完整验证，标记 PARTIAL。

**旧 Plan 能否被直接修改？**

不能。数据库触发器拒绝已批准 Plan 的任务/依赖/交付物变更；测试通过。

**错误审批能否激活计划？**

不能。签名、hash、用途、目标、会话、nonce 均校验；测试通过。
