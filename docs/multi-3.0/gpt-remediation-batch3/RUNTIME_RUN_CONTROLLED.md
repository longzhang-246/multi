# RuntimeRun 受控生命周期

日期：2026-12-02  
状态：**TESTED**

## 代码

- `state-machine.ts` 增加 `RuntimeRun` 对象类型。
- 表绑定：`runtime_runs`。
- 迁移：

```text
QUEUED → RUNNING → COMPLETED / FAILED / CANCELLED
```

- `transitionRow` extraSet 只允许：
  - `ended_at=?,result_json=?`
  - `ended_at=?,error_code=?`

## 入口

- RuntimeExecutor 插入 runtime_run 后 recordObjectState(RUNNING)。
- 成功：transitionRow RUNNING→COMPLETED。
- 失败/超时：transitionRow RUNNING→FAILED。
- Lease 过期恢复：若存在 RUNNING runtime_run，transitionRow FAILED。

## 测试

```text
runtime-budget.test PASS
tasks.test PASS
state-consistency.test PASS
Multi3 53/53
旧回归 437/437
```

## 仍未完成

- runtime_runs 不是六对象，已单独受控但不是 P1-01 六对象范围。
- Task.owner 仍是 CAS 字段更新，不是状态迁移。
- Provider 密码学身份、预算自动暂停、完整 UI E2E 仍未完成。
