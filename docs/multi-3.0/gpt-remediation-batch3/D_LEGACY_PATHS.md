# 第三批：旧 API / Worker / 自动恢复 / 迁移

日期：2026-12-02  
状态：**IN_PROGRESS，仍有绕过**

## 静态扫描

`STATE_WRITE_SCAN.txt` 记录 56 个状态写入命中。未逐项改为统一状态机。

## 已知绕过

- Worker CLI/WorkerEngine 通过 TaskScheduler 间接写业务表，但 TaskScheduler 本身未走状态机。
- AutoRecoveryService 调 `recoverExpired()`，后者直接 UPDATE plan_tasks。
- 迁移逻辑直接 INSERT 状态。
- 旧 API 仍可调 PlanService/RequirementsService。
- 旧 `TaskStateMachine` 与 `UnifiedStateMachine` 并存。

## 数据保护

- 正式 2.2.85 未修改。
- 正式数据库未修改。
- Legacy 任务保持 LEGACY_UNVERIFIED。
- 未删除历史记录。

## 未完成

- 旧 API 统一中间件。
- 旧状态机合并。
- 迁移/回滚测试本批未新增。
