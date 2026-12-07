# OS Worker 并发失败修复报告

日期：2026-12-02  
候选：`E:\codex\Codex-Auto-Runner\multi3-session\recover-M3-001\candidate`  
候选 HEAD：`ca17287`  
目标分支最终 HEAD：`278c93a`

## 现象

`os-worker.test.js` 偶发：

```text
expected [0, 1]
actual   [1, 1]
```

原始失败日志：

```text
E:\codex\Codex-Auto-Runner\multi3-session\recover-M3-001\test-2.log
```

## 复现

在候选隔离区连续运行 50 次，失败 2 次，均得到两个 Worker 的 stderr：

```json
{"owner":"A","error":"database is locked"}
{"owner":"B","error":"TASK_NOT_READY:RUNNING"}
```

A 已经推进任务状态，但在自己的事务提交时触发 SQLite 锁错误；B 看到 RUNNING 后正常拒绝。最终两个进程都是非 0。

## 根因

不是 Plan/权限业务逻辑，而是 SQLite WAL 下的延迟事务：

- `db.transaction(fn)()` 默认是 deferred。
- 两个连接都先读 READY，再尝试写。
- 后写者遇到 `SQLITE_BUSY_SNAPSHOT`。
- `busy_timeout` 不会重试这种快照冲突，直接报 `database is locked`。

## 修复

`transaction()` 改为立即事务：

```ts
export function transaction<T>(db: Multi3Db, fn: () => T): T {
  return db.transaction(fn).immediate();
}
```

这样写事务在进入时就拿写锁，避免“读到旧快照后再写”的竞态。

候选提交：

```text
ca17287 fix(multi3): serialize write transactions with begin immediate
```

## 验证

候选：

```text
os-worker 连续 50 次：0 失败
Multi3 43/43 PASS
旧回归 436/436 PASS
```

目标分支：

```text
构建：PASS
Multi3 43/43 PASS
旧回归 436/436 PASS
os-worker 连续 30 次：0 失败
```

## 提交转移

候选两个提交通过 `format-patch` 应用到目标分支：

```text
2d81df6 fix(multi3): implement M3-001
278c93a fix(multi3): serialize write transactions with begin immediate
```

没有合并主分支，没有发布 MSI。

## 注意

该修复改变了全局事务模式，所有写事务现在立即取锁。当前全量测试通过，但高并发压力仍只覆盖 `os-worker` 这一条链，不能据此宣称所有并发场景已经验证。
