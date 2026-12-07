# P3-14-02-R4 并行任务独立集成

## 真实验收

隔离工程两个无依赖任务：

```text
task A: src/moduleA.js + hardcoded password
task B: src/moduleC.js + safe function
```

并发执行。

## 结果

任务 A：

```text
GPT/DeepSeek/Qwen = Critical
Consensus = Blocked
Final = 未执行/不通过
Integrator = 未集成任务A
commit = 无
```

任务 B：

```text
三模型 = approved
task-level Final = true (DeepSeek，独立于 Qwen Developer)
task-level Integrator = true
test = node --test tests/moduleC.test.js
commit = e63703ed8816a3669f49fd174a12045aadeac804
```

Task-level commit 只包含：

```text
src/moduleC.js
```

没有包含 moduleA/password。

## 任务隔离

- 任务 A/B 独立 Worktree；
- 任务 A 的 password 未进入任务 B 的 branch/commit；
- 任务 B 没有因任务 A Blocked 被取消；
- 任务 B 完成自己的 Review/Final/Integrator；
- 全局 `report.ok=false`，全局 integration 无 commit。

## 全局 vs 任务级

| 项目 | 结果 |
| --- | --- |
| 任务级集成 | REAL_PASS |
| 全局集成 | 仍然 Blocked（任务 A 安全问题） |
| 任务 A commit | 无 |
| 任务 B commit | e63703e |

## 证据

- `docs/evidence/consensus-parallel-r4-report.json`
- `docs/evidence/consensus-parallel-r4-summary.json`
- `docs/evidence/consensus-parallel-r4-run.txt`

## 限制

TaskStatus 状态机不允许 Completed→Blocked，任务 A 仍是 Completed，但 Review/Consensus 为 Blocked，不能合并。
