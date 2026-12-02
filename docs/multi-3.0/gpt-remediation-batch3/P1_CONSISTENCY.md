# P1-01 状态机对账与迁移安全

日期：2026-12-02  
状态：**PARTIAL，不可宣布六对象全面接管**

## transitionRow 安全加固

文件：`src/core/multi3/state-machine.ts`

- `type → table` 严格白名单。
- `extraSet` 只允许 Delivery 的固定片段。
- 表名/片段不含用户输入。
- SQL 参数全部绑定。
- 状态更新与 state_registry 同事务。
- `changes !== 1` 抛 `STATE_CONFLICT`。

反向保护：

```text
STATE_TABLE_NOT_ALLOWED
STATE_EXTRA_SET_NOT_ALLOWED
STATE_CONFLICT
```

## 状态一致性对账

文件：`src/core/multi3/state-consistency.ts`

检查六对象业务表与 state_registry：

```text
MISSING_REGISTRY
ORPHAN_REGISTRY
STATUS_MISMATCH
MISSING_AUDIT
```

只报告，不自动猜、不静默修复。  
`repairPlan()` 只给出人工处理建议。

API：

```text
GET /api/v3/state-consistency
```

测试：

```text
state-consistency.test.ts PASS
api.test.ts PASS
```

## 状态写入扫描

从 26 条降至 **23 条命中**，清单见 `STATE_WRITE_SCAN_AFTER.txt`。

已受控：

- Plan approve/activate
- Requirement change supersede
- Delivery accept
- Task claim/complete/fail/pause/resume/retry（`writeTaskState` 条件更新）

仍未受控/未核对：

- `reviews` 仍是 INSERT + recordObjectState，没有迁移入口。
- `task_runs` complete/fail 是 UPDATE + recordObjectState，不是 transitionRow。
- `runtime_runs` 不是六对象，但仍直接 UPDATE。
- `requirement_versions` 冻结/新版本仍是 INSERT + record。
- 旧 API、自动恢复、迁移路径未逐条改。
- 审计缺失检查会把未写审计的测试数据报出来；生产写入仍需补齐。

## 测试

```text
Multi3：44/44 PASS
旧系统：436/436 PASS
```

## 结论

```text
迁移安全：已加固
全库对账：已实现（只报告）
六对象全部写入接管：未完成
P1-01：IN_PROGRESS
```
