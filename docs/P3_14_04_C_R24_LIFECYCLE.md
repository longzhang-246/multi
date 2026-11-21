# P3-14-04-C-R24 生产生命周期彻底修复

## 修改文件

- `src/core/orchestrator.ts`
- `tests/orchestrator-lifecycle.test.ts`
- `docs/evidence/unit-tests-p3-14-04-c-r24.txt`
- `docs/evidence/r24-lifecycle-events.jsonl`
- `docs/evidence/r24-lifecycle-test.txt`

## 根因

1. run/resume 在 project 存在性检查前初始化审计：非法项目先创建日志再抛错，无 finish。
2. `openProductionAudit` 非事务：Session 创建成功、ProjectLog/Guard 失败时资源残留。
3. `finish()` 没有统一 finally 关闭；清理失败被静默吞掉。
4. `closeProductionAudit()` 某一步失败会阻止后续步骤。
5. `finish()` 不幂等，可重复写终态事件。
6. 没有真实 lifecycle 故障测试。

## 修复

- run/resume 先校验 project，再 openProductionAudit。
- openProductionAudit 改成事务：
  - 失败时移除 listener/guard；
  - close session/rebuild index 尽力执行；
  - 保留原始 init 错误。
- closeProductionAudit 逐项容错：
  - listener remove、guard clear、session close、index rebuild 各自 try；
  - 汇总 errors 到 auditCloseError；
  - 重复调用安全。
- finish：
  - `finishedReportIds` 幂等；
  - try/finally 清理；
  - 清理失败记录 `production_audit_close_failed`；
  - 不覆盖原始业务异常。
- run 的 logDir mkdir 失败时 close audit 后抛出。
- 新增真实 Orchestrator 测试：
  - 非法 project：不创建日志；
  - Session 初始化失败：无 Guard/Listener 残留；
  - 重复 finish：终态事件只一次；
  - Session close 失败：Guard 仍清理、错误记录；
  - 连续 10 次真实 Run：listener=0、guard=undefined、10 个独立 session。

## 测试

```text
全量：164/164
lifecycle：5/5
```

原始输出：

- `docs/evidence/unit-tests-p3-14-04-c-r24.txt`
- `docs/evidence/r24-lifecycle-test.txt`

## 监听器数量

连续 10 次 Run 后：

```text
store.listenerCount('event') === 0
store.statusGuard === undefined
sessions === 10
```

## 异常注入

- 非法 project：无日志资源；
- Session 初始化失败：无 Guard/Listener；
- Session close 失败：其他清理继续，auditCloseError 记录；
- 重复 finish：orchestrator_finished 只写一次。

## 未完成风险

- Worker 异常退出期间的生命周期专项（R10 已有，但不是 R24 新测试）；
- Index rebuild 失败注入；
- 连续不同项目隔离专项；
- 真实进程强杀/Claim/Commit 故障仍属后续阶段；
- GPT 独立审查未进行。

## Git

```text
branch = p3-14-04-c-r24
HEAD = 待提交
R21 d8439f8 / R22 620d0f6 / R23 e2836a8 保留
main = db227ca 未合并
```
