# 第二批整改任务账本

日期：2026-12-02

| ID | 任务 | 状态 | 证据 |
|---|---|---|---|
| A-01 | 考试结果签发 | **TESTED** | `ExamService` / `exam-credentials.test.ts` |
| A-02 | 凭证绑定 | **TESTED** | `exam_credentials` / 绑定测试 |
| A-03 | 权限授予 | **TESTED** | role permissions / p0-gates |
| A-04 | 重新考试机制 | **IN_PROGRESS** | 仅凭证 verify |
| A-05 | 反向测试 | **TESTED（部分）** | `exam-credentials.test.ts`、`p0-gates.test.ts` |
| B-01 | Requirement 状态机 | **IN_PROGRESS** | `state-machine.ts`，未接管 |
| B-02 | Plan 状态机 | **IN_PROGRESS** | 未接管 |
| B-03 | Task 状态机 | **IN_PROGRESS** | 未接管 |
| B-04 | Run 状态机 | **IN_PROGRESS** | 未接管 |
| B-05 | Review 状态机 | **IN_PROGRESS** | 未接管 |
| B-06 | Delivery 状态机 | **IN_PROGRESS** | 未接管 |
| B-07 | 清理绕过路径 | **IN_PROGRESS** | 仍有直接 UPDATE |
| B-08 | 数据一致性 | **IN_PROGRESS** | 未对账 |
| C | 状态机反向测试 | **PARTIAL** | 机制测试，不是全面接管 |
| D | 旧 API | **IN_PROGRESS** | 未接管 |
| E | 证据/账本 | **IN_PROGRESS** | 本目录 |
| F | 集成测试 | **PARTIAL** | `F_INTEGRATION.md` |

## 测试

```text
Multi3：43/43 PASS
标准命令：exit 0
旧回归：415/415 PASS
```

## 结论

```text
COMPLETED：0
P0-02：未全部通过
P1-01：未通过
```
