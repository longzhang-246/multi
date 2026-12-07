# Phase 3 迁移报告

日期：2026-12-02  
状态：**MIG-01 部分；MIG-02/03 未完成**

## 已有

```text
src/core/multi3/migrate.ts
tests/multi3/migrate.test.ts
```

样本测试：

```text
projects=15
agents=256
tasks=128
dependencies=133
迁移后 tasks=128
legacy plans=11
fake approvals=0
回滚 projects=0
源 JSON 不变
```

## MIG-01 数据盘点

已盘点：

- projects
- agents
- tasks
- dependencies

未盘点/未映射：

- messages
- events
- runs/checkpoints/workspaces
- testResults
- reviews
- usage
- approvals/handoffs
- permissionAudits

## MIG-02 补齐迁移

未实现。

## MIG-03 隔离副本对账

只做了项目/任务样本；未做全量对账，未操作正式数据库。

## 结论

```text
核心结构迁移：PARTIAL
消息/事件/运行历史：未迁移
正式数据：未迁移
```
