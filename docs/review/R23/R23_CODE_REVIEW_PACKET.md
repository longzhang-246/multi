# R23 独立源码审查材料包

## Git

- branch: `p3-14-04-c-r23`
- HEAD: `e2836a8`
- implementation commit: `af9b8e1`
- R22: `620d0f6`
- R21: `d8439f8`
- main: `db227ca`（未合并）
- 全量：159/159
- 本轮未修改生产代码

## 1. git diff

`R23_DIFF.patch` = `git diff 620d0f6..e2836a8`

## 2. closeProductionAudit()

`src/core/orchestrator.ts:313-333`

```ts
private closeProductionAudit(): void {
  const listener = this.sessionListener;
  this.sessionListener = undefined;
  if (listener) this.store.off('event', listener);
  this.store.setStatusGuard(undefined);
  const errors: string[] = [];
  try { this.sessionLog?.close(); } catch (error) { errors.push(`session close: ${(error as Error).message}`); }
  try { this.projectLog?.rebuildIndex(); } catch (error) { errors.push(`project index: ${(error as Error).message}`); }
  this.sessionLog = undefined;
  this.projectLog = undefined;
  this.consistency = undefined;
  if (errors.length) {
    this.auditCloseError = errors.join('; ');
    throw new Error(`production audit cleanup failed: ${this.auditCloseError}`);
  }
}
```

## 3. finish()

`src/core/orchestrator.ts:1493-1519`

```ts
private finish(report: OrchestrationReport, logDir: string): OrchestrationReport {
  report.finishedAt = report.finishedAt || nowIso();
  report.reportPath = path.join(logDir, 'report.json');
  try {
    fs.writeFileSync(report.reportPath, JSON.stringify(report, null, 2), 'utf8');
    this.store.appendEvent('orchestrator_finished', { ... });
  } finally {
    try {
      this.closeProductionAudit();
    } catch (error) {
      this.auditCloseError = (error as Error).message;
      try {
        this.store.appendEvent('production_audit_close_failed', { ... });
      } catch { /* retained in auditCloseError */ }
    }
  }
  return report;
}
```

## 4. run() / resume()

- `resume():1153-1156`
- `run():1277-1280`

当前顺序：

```ts
const project = this.store.getProject(projectId);
this.openProductionAudit(projectId);
if (!project) throw new Error(`项目不存在: ${projectId}`);
```

**发现：** 审计初始化发生在 project 存在性检查之前。非法 project 会先创建 session/project 日志，然后抛错，不会进入 finish，留下未关闭审计。

`run()` 的 try 起始点晚于 `openProductionAudit`、`newId`、`fs.mkdirSync(logDir)`、report/state 构建；这些早期异常同样不会进入 finish。

## 5-7. 测试文件

- `orchestrator.test.ts`
- `orchestrator-resume.test.ts`
- `integrator-claim.test.ts`

## 8. 全量输出

`unit-tests-p3-14-04-c-r23.txt`

## 审查重点发现

1. `finish()` 对正常/已捕获异常路径会 finally 清理；
2. 但 `run()/resume()` 早期异常（project 检查、mkdir、report 初始化）不会进入 finish；
3. `closeProductionAudit()` 的 `store.off`/`setStatusGuard` 不在 try 内；若这两步抛错，后续 session/index 清理不会执行；
4. 重复 finish 未测试；会重复写 report/orchestrator_finished，close 本身幂等；
5. 多次 Run 通过 openProductionAudit 先 close 防累积，但没有监听器计数测试；
6. Store guard 在 finish 清理；orchestrator.test.ts 已实际断言；
7. resume 测试只覆盖“无任务恢复 + 初始化/清理”，没有验证真实未完成任务恢复；
8. Claim：
   - RESERVED/CORRUPT/COMPLETED 不再返回 passed:true；
   - fingerprint 冲突测试通过；
   - `completeIntegration` 仍 tmp+rename；
   - RESERVED 无 TTL/自动恢复，空/CORRUPT 永久阻断；
   - 残留 final claim 会永久锁定，tmp 单独不阻断；
9. 没有真实 Claim/Commit/Supervisor SIGKILL 测试；
10. 没有生产日志写失败注入。

## Git 状态

```text
branch = p3-14-04-c-r23
HEAD = e2836a8
main = db227ca
R21 = d8439f8
R22 = 620d0f6
```
