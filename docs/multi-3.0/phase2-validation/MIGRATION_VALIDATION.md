# T09 旧系统迁移专项验证

日期：2026-12-02  
结论：**项目/Agent/任务/依赖迁移与回滚通过；消息/事件/运行历史未迁移**

## 代码

```text
src/core/multi3/migrate.ts
```

## 测试

```text
node dist/tests/multi3/migrate.test.js PASS
```

日志：`logs/multi3/migrate.test.log`。

## 测试数据

`tests/fixtures/legacy-state.json` 是 2.2.85 真实状态的副本，不是正式生产库。

## 结果

```text
projects=15
agents=256
tasks=128
dependencies=133

迁移：
projects=15
tasks=128
legacy plans=11
fake approvals=0

回滚：
projects=0
sourceUnchanged=true
```

## 已验证

- dry-run 计数与源 hash。
- 项目/Agent/任务/依赖迁移。
- 旧任务为 PENDING，计划 DRAFT/LEGACY_UNVERIFIED。
- 不伪造 BOSS 审批。
- 迁移前 DB 备份。
- 回滚恢复空库。
- 源 JSON 不变。

## 未验证/缺口

1. 群聊消息（messages）未迁移。
2. 事件日志（events）未迁移。
3. runs/checkpoints/workspaces/testResults/reviews/usage 未迁移。
4. 重复迁移和迁移中断恢复未测。
5. 正式 2.2.85 数据库未迁移。
6. 旧 Agent 权限/考试映射为 PENDING，未做能力映射。

## 重点问题回答

**旧系统能否安全迁移？**

部分。核心项目/任务/依赖可 dry-run、迁移、回滚；但消息、事件、运行证据未迁，不能算完整迁移。
