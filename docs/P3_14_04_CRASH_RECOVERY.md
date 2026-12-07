# P3-14-04 崩溃恢复

## PoC 已有

- WorkerHost 真实进程 kill；
- pause/resume；
- restart；
- 父进程退出清理机制（WorkerHost 测试）。

## 未接入

- TaskExecutor Worker 崩溃；
- Provider 在 Worker 内崩溃；
- 三个 Worker 中一个崩溃；
- Supervisor 崩溃；
- Windows 重启恢复；
- Worker 失联；
- 重复结果去重；
- checkpoint/Handoff 恢复。

## 结论

崩溃恢复 **PARTIAL**，不能把 echo/sleep PoC 冒充三模型恢复验收。

## 安全

- 失败不伪造 Completed；
- 现有六向接管仍在 Supervisor 进程内；
- Worker 进程化后必须重新接入 Handoff。
