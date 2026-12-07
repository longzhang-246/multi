# R22 独立源码审查材料包

## 0. 审查状态

- 分支：`p3-14-04-c-r22`
- HEAD：`620d0f6`
- R21：`d8439f8`（保留）
- main：`db227ca`（未合并）
- 全量：155/155 PASS
- 审查结论建议：**NOT READY / 需要修复后再审**

### 审查前必须知道的阻断缺陷

1. `finish()` 没有调用 `closeProductionAudit()`：
   - `orchestrator.ts:1486`
   - 因此 Store `statusGuard` 在 run 结束后仍保留；
   - session listener 未移除；
   - 文档 `P3_14_04_C_R22_PRODUCTION_WIRING.md` 声称 finish 关闭，不属实。
2. `tests/orchestrator.test.ts` 中拟增加的 projectLog/session/claim/statusGuard 断言**没有实际写入测试文件**；当前测试只验证原有 Orchestrator 行为。
3. `resume()` 没有真实测试。
4. `reserveIntegration()` 的 fingerprint 冲突测试不存在。
5. `completeIntegration()` 仍是 tmp+rename，不是原子替换；崩溃可留下 RESERVED/tmp。
6. 没有 Claim TTL/owner 恢复、进程强杀、Supervisor 重启测试。
7. Claim 已存在时 integrate 返回 `passed:false`，不会验证后返回 already integrated；安全但未完成需求。
8. `run()`/`resume()` 在 project 存在性检查前初始化审计；非法 project 会先创建日志，然后抛错，无 finish 清理。

---

## 1. Git diff

文件：[R22_DIFF.patch](R22_DIFF.patch)

```text
 src/core/log-consistency.ts                 | 38 +++++++++++----
 src/core/orchestrator.ts                    | 71 +++++++++++++++++++++++++---
 docs/...                                    | 文档/证据
```

命令：

```text
git diff d8439f8..620d0f6
```

---

## 2. 生产初始化

文件：`src/core/orchestrator.ts`

- `openProductionAudit()`：284
- `closeProductionAudit()`：312
- `resume()`：1146，调用 openProductionAudit 在 1148
- `run()`：1270，调用 openProductionAudit 在 1272
- `finish()`：1486，**未调用 closeProductionAudit**

初始化内容：

```ts
private openProductionAudit(projectId: string): void {
  this.closeProductionAudit();
  const session = ProjectSessionLog.open(this.runsDir, projectId);
  const project = new ProjectLogStore(this.runsDir, projectId);
  const guard = new LogConsistencyGuard(project, this.runsDir);
  this.sessionLog = session;
  this.projectLog = project;
  this.consistency = guard;
  this.sessionListener = (event) => { ... };
  this.store.on('event', this.sessionListener);
  this.store.setStatusGuard((task, to, patch) => { ... });
}
```

---

## 3. Integrator 完整路径

文件：`src/core/orchestrator.ts:993-1130`

当前顺序：

```text
校验任务/ReviewGate
→ integrationKey
→ fingerprint
→ reserveIntegration (openSync wx)
→ workspace/task/agent 副作用
→ merge
→ test
→ commit
→ git HEAD
→ git blob vs worktree hash
→ persistCritical
→ completeIntegration
→ Review
→ Completed
```

关键行：

- claim：1028-1032
- workspace/task：1033+
- commit：1108
- HEAD：1109
- hash：1116-1123
- audit：1125
- complete claim：1130
- statuses：1131-1132

---

## 4. Claim 代码

文件：`src/core/log-consistency.ts`

- `reserveIntegration`：125-153
- `completeIntegration`：155-160
- `markIntegrationUnknown`：162-166
- `releaseIntegration`：168-170

`reserveIntegration` 现在使用：

```ts
const fd = fs.openSync(file, 'wx');
fs.writeFileSync(fd, JSON.stringify({ ... state: 'RESERVED', ownerPid }));
fs.closeSync(fd);
```

已有：

- EEXIST 处理；
- CORRUPT 处理；
- fingerprint conflict 返回；
- RESERVED/COMPLETED/CORRUPT 不返回 passed:true（integrate 侧 passed:false）。

未完成：

- 无 TTL/owner 心跳；
- 无 RESERVED 崩溃恢复；
- complete 仍 tmp+rename；
- 无实际 fingerprint 冲突测试。

---

## 5. 测试证据

### 全量

文件：[unit-tests-p3-14-04-c-r22.txt](../evidence/unit-tests-p3-14-04-c-r22.txt)

```text
# tests 155
# pass 155
# fail 0
```

### Orchestrator.run()

文件：[R22_ORCHESTRATOR_RUN_TEST.txt](R22_ORCHESTRATOR_RUN_TEST.txt)

```text
# tests 1
# pass 1
# fail 0
```

注意：当前测试未断言 projectLog/session/claim/statusGuard。

### Claim/Hash/Log 相关

文件：[R22_CLAIM_HASH_LOG_TESTS.txt](R22_CLAIM_HASH_LOG_TESTS.txt)

```text
# tests 13
# pass 13
# fail 0
```

### Orchestrator.resume()

**没有测试**。全仓库 `orchestrator.resume()` 无测试。

### 项目日志 / session 日志

测试使用临时 `dir` 并在结束时 `fs.rmSync`；没有持久化证据副本。不能提供真实项目 session JSONL 原文件。

### Claim 原子/fingerprint

- 两真实进程 claim：`integrator-race.test.ts`
- reserve/complete/release：`integrator-claim.test.ts`
- **fingerprint 冲突测试：不存在**

### Git HEAD/文件哈希

- `integrator-race.test.ts` 两个哈希测试通过；
- 没有真实 Orchestrator 集成后的 HEAD+hash 证据文件。

### 日志失败保护

- `log-consistency.test.ts` 直接注入 events.jsonl 为目录，验证抛错；
- **没有生产 Orchestrator 内日志失败注入**。

---

## 6. Git 状态

```text
branch = p3-14-04-c-r22
HEAD   = 620d0f6
main   = db227ca
R21    = d8439f8
```

- 生产代码未提交修改：无；
- 未跟踪审查材料：`docs/review/*`；
- 测试失败：无（155/155）；
- R21 基线：保留。

---

## 7. 未完成验收

1. 两个真实 Integrator 完整并发执行。
2. Claim 创建后强杀。
3. Commit 前/中/后强杀。
4. Supervisor 强杀及重启恢复。
5. `resume()` 自动对账恢复。
6. 真实生产日志写入失败注入。
7. OUTCOME_UNKNOWN 恢复验证。
8. fingerprint 冲突真实测试。
9. finish 关闭审计资源修复与测试。
10. GPT 独立审查。

---

## 8. 结论

R22 已修复 R21 指出的“生产初始化完全缺失”主要问题，但仍存在 finish 未关闭守卫、resume 未测试、fingerprint 未测、崩溃恢复未验证等阻断项。

**建议 GPT 结论：REJECTED 或 APPROVED_WITH_CONDITIONS，不能 APPROVED。**
