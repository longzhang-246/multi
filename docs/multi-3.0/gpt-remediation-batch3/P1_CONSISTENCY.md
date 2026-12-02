# P1-01 状态机接管与对账

日期：2026-12-02  
HEAD：以 Git 为准  
状态：**PARTIAL**

## 已统一

### Plan / Requirement / Delivery

`transitionRow`：

- type→table 白名单
- extraSet 白名单
- `WHERE id=? AND status=from`
- changes≠1 → `STATE_CONFLICT`
- 同事务 `recordObjectState`

### Task

`state.ts::writeTaskState` 已改为调用 `transitionRow`：

```text
Task / plan_tasks
```

Scheduler 的 READY/claim/pause/resume/retry/complete/fail/recovery 都经过 `writeTaskState`。  
为兼容现有执行链显式允许：

```text
READY→PAUSED
RUNNING→COMPLETED
RUNNING→READY
```

### Run

`tasks.ts` 的完成/失败/Lease 过期恢复改为：

```text
transitionRow(Run, task_runs, ..., 'ended_at=?')
```

同时保留 `task_run_credentials` 与 fencing 校验。

### Review

`reviewer_assignments` 作为 Review 生命周期对象：

- 创建：ASSIGNED + recordObjectState
- start：ASSIGNED→IN_PROGRESS
- submit：IN_PROGRESS→APPROVED/CHANGES_REQUESTED
- cancel：→CANCELLED
- `reviews` 继续保存审查结果与 findings

Review 生命周期已接入受控迁移。

## 对账

`state-consistency.ts`：

```text
MISSING_REGISTRY
ORPHAN_REGISTRY
STATUS_MISMATCH
MISSING_AUDIT
```

只报告，不自动修复。API：

```text
GET /api/v3/state-consistency
```

未完成：项目 ID 一致性、对象版本一致性、重复登记、并发瞬时快照。

## 扫描

从 23 条降至 **19 条命中**（Review 已从扫描移除）：

`STATE_WRITE_SCAN_AFTER.txt`

剩余包括：

- Requirement 冻结/新版本 INSERT + record
- runtime_runs 更新（非六对象）
- 非状态对象（agents/chat/defects/reservations）
- `state-machine.ts`/`state.ts` 自身实现

## 测试

```text
Multi3：44/44 PASS
旧系统：436/436 PASS
```

## 结论

```text
Plan/Requirement/Delivery：受控
Task：受控
Run：受控
Review：受控
全库对账：只报告，未完成版本/项目一致性
P1-01：IN_PROGRESS（剩余非六对象/INSERT 路径）
```

## 状态历史与版本对账

新增：

- `state_registry_history`
- 每次 recordObjectState 写一条历史
- `VERSION_REGRESSION`
- `VERSION_MISMATCH`
- `DUPLICATE_REGISTRY`
- `AUDIT_BINDING_MISMATCH`

对账仍只报告，不自动修改。

测试：

```text
state-consistency.test PASS
Multi3 44/44 PASS
旧回归 436/436 PASS（第二次全量）
```

## 项目 ID 与历史

- state_registry 增加 project_id
- state_registry_history 增加 project_id / from_status
- recordObjectState 自动从业务对象父链解析项目
- 对账新增 PROJECT_ID_MISMATCH
- 历史版本与当前登记比较，报告 VERSION_REGRESSION/VERSION_MISMATCH

测试：state-consistency.test PASS，Multi3 44/44，旧回归 436/436。

## 历史哈希链

state_registry_history 增加：

- prev_hash
- entry_hash

每个条目对 object/type/status/from_status/version/project/recordedAt/prevHash 计算 SHA-256 链。

对账新增：

- HISTORY_TAMPERED
- MISSING_HISTORY

测试手动插入错误哈希，报告 HISTORY_TAMPERED。仍只报告，不自动修复。

最新测试：Multi3 44/44，旧回归 436/436。

## 审计项目绑定

- 新增 AUDIT_PROJECT_MISMATCH。
- 比较业务对象 projectId 与最新审计事件 project_id。
- 测试写入错误项目审计事件，报告 mismatch。
- 仍只报告，不自动修复。

最新：Multi3 53/53，旧回归 437/437。
