# R24 冻结版本独立源码审查材料

## 1. 版本信息

```text
branch = p3-14-04-c-r24
HEAD = c8f7adb
R23 = e2836a8
R22 = 620d0f6
R21 = d8439f8
main = db227ca
全量 = 164/164
```

本轮只整理材料，未修改生产代码，未创建 commit，未合并 main。

---

## 2. R23 → R24 修改摘要

生产代码只改 `src/core/orchestrator.ts`：

- `run()`/`resume()` 先校验 project，再初始化审计；
- `openProductionAudit()` 改为可回滚初始化；
- `closeProductionAudit()` 逐项容错；
- `finish()` try/finally + `finishedReportIds` 幂等；
- `run()` logDir 创建失败时清理审计。

测试新增：

- `tests/orchestrator-lifecycle.test.ts`

历史 R23/R24 审查材料也包含在 diff 中，但不是生产代码。

完整 patch：`R24_DIFF.patch`

---

## 3. 修改文件清单

生产：

- `src/core/orchestrator.ts`

测试：

- `tests/orchestrator-lifecycle.test.ts`

证据/文档：

- `docs/P3_14_04_C_R24_LIFECYCLE.md`
- `docs/evidence/unit-tests-p3-14-04-c-r24.txt`
- `docs/evidence/r24-lifecycle-test.txt`
- `docs/evidence/r24-lifecycle-events.jsonl`
- `docs/review/R23/*`
- `docs/review/R24/pre-test-flaky.txt`

---

## 4. 关键函数位置

- `openProductionAudit()`：`src/core/orchestrator.ts:286`
- `closeProductionAudit()`：`src/core/orchestrator.ts:328`
- `resume()`：`src/core/orchestrator.ts:1171`
- `run()`：`src/core/orchestrator.ts:1295`
- `finish()`：`src/core/orchestrator.ts:1511`

当前 `run/resume` 顺序：

```ts
const project = this.store.getProject(projectId);
if (!project) throw new Error(`项目不存在: ${projectId}`);
this.openProductionAudit(projectId);
```

---

## 5. 测试证据

- 全量：`unit-tests-p3-14-04-c-r24.txt` → 164/164
- lifecycle：`r24-lifecycle-test.txt` → 5/5
- resume：`R24_RESUME_TEST.txt` → 1/1
- 真实 10 次 Run 事件：`r24-lifecycle-events.jsonl`

### 覆盖

1. 非法 project：不创建日志；
2. Session 初始化失败：无 Guard/Listener；
3. 重复 finish：终态事件只一次；
4. Session close 失败：Guard 清理、错误记录；
5. 连续 10 次真实 Run：listener=0、guard=undefined、10 个 session。

---

## 6. 已知风险 / 待 GPT 判断

1. `openProductionAudit` 的 catch 中 `setStatusGuard(undefined)` 不在 try 内；若它抛错，后续 session close/index rebuild 会被跳过，并可能掩盖原始 init 错误。
2. `closeProductionAudit` 的 listener remove/guard clear/session close/index rebuild 已分别 try，但 **Index rebuild 失败未真实注入测试**。
3. `finish` 幂等基于 `finishedReportIds`；重复 finish 不重复事件，但 **finish 的 report 写失败/close 失败组合没有专门测试**。
4. `resume` 测试只覆盖“无任务 recovery + 初始化/清理”；未验证真实未完成任务恢复。
5. 连续 10 次 Run 使用同一项目；未做跨项目隔离测试。
6. Session close 失败通过 monkeypatch 注入，不是真实文件系统故障。
7. Worker 异常退出生命周期专项未在 R24 重跑。
8. R24 不覆盖 Claim/Commit/Supervisor 强杀、生产日志失败、OUTCOME_UNKNOWN 恢复。
9. 没有 GPT 独立审查结论；不能宣布 APPROVED。

---

## 7. 未完成项目

- Worker 异常生命周期专项；
- Index rebuild 失败真实注入；
- 跨项目连续 Run；
- Claim/Commit/Supervisor 真实强杀；
- 生产日志写入失败注入；
- OUTCOME_UNKNOWN 恢复；
- GPT 独立审查。

---

## 8. Git 状态

完整输出见 `GIT_STATUS.txt`。

关键：

```text
HEAD c8f7adb
R21 d8439f8
R22 620d0f6
R23 e2836a8
main db227ca
```

当前未跟踪文件仅为 `docs/review/R24/*` 审查材料；生产代码没有未提交修改。

---

## 9. 给 GPT 的审查问题

1. run() 初始化失败是否完整回滚，包括 `openProductionAudit` catch 内二次异常？
2. resume() 是否真正支持已有任务恢复，而不只是初始化/清理？
3. closeProductionAudit 每一步是否独立容错？
4. finish 是否真正幂等（report 写失败、close 失败场景）？
5. 连续 10 次 Run 是否没有 listener 泄漏？
6. Store Guard 是否可能跨项目/跨 Run 残留？
7. Session 是否可能串项目？
8. Index rebuild 失败是否影响其他清理？
9. Worker 异常退出是否存在资源泄漏？
10. 是否存在“测试通过但生产主链路未调用”的路径？

---

## 10. 审查建议

当前材料可供独立源码审查，但根据已知风险，不能预判 APPROVED。  
建议 GPT 重点检查 `openProductionAudit` catch 的二次异常、resume 实际恢复和跨项目隔离。
