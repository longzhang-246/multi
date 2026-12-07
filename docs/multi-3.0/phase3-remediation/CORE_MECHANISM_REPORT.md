# Phase 3 核心机制报告

日期：2026-12-02  
状态：**CORE-01/03/04 已测试；CORE-02/05/06/07/08 仍不完整**

## CORE-01 Scheduler

新增：

```text
src/core/multi3/tasks.ts
- pause()
- resume()
- retry()
```

已有：

- claim/complete/fail
- Lease/Fencing
- RuntimeExecutor 超时
- recoverExpired

测试：

```text
node dist/tests/multi3/phase3-core.test.ts PASS
pause → PAUSED
resume → READY
FAILED → retry → READY
```

仍未完成：

- 自动重试退避/最大次数策略未接 Scheduler
- 超时取消 Worker 进程未完整联动
- 暂停真实 Worker 进程未实现

## CORE-03 Outbox Relay

新增：

```text
src/core/multi3/outbox-relay.ts
outbox_attempts
outbox_dead_letters
```

行为：

- 成功 → published_at
- 失败 → attempt 记录
- 达到 maxAttempts → dead letter
- 已发布/死信不重复处理

测试：

```text
第一次：published=1 retried=1 dead=0
第二次：retried=1 dead=1
第三次：无动作
```

仍未完成：

- 没有常驻 relay 进程
- 没有指数退避
- 没有外部消息系统

## CORE-04 Handoff

新增：

```text
src/core/multi3/handoff.ts
handoff_records
```

规则：

- 必须消费 BOSS `HANDOFF` 审批
- 审批绑定 taskId/planVersion/from/to 的 content hash
- 已批准 Plan 不允许直接换负责人：`HANDOFF_REQUIRES_NEW_PLAN_VERSION`
- PROPOSED Plan 可交接并更新 owner

测试通过。

仍未完成：

- 已批准 Plan 的“新 Plan 版本 + 审批 + 交接”完整链
- 交接后的 Worker 重启/证据继承

## 其他 CORE

```text
CORE-02 Lease/Fencing：已有基础测试，崩溃自动恢复不完整
CORE-05 进度：已有临界路径，但阻塞未完整反映为 AT_RISK
CORE-06 统一状态机：Task 有，Requirement/Plan/Run/Review/Delivery 未统一
CORE-07 群聊追踪：chat 有 message/dispatch，未绑 planTaskId
CORE-08 交付：扫描/SHA 有，Waiver 未完整
```
