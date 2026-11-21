# P3-14-04-B 安全与故障状态

## 安全

- Worker 不写 StateStore；
- Supervisor 单写；
- 只传当前 Provider Key；
- Worker 仅获得自己 Worktree 路径；
- Worker 不执行 Integrator；
- ReviewGate/Consensus/Final 保持。

未验证：

- OS 级 Worktree 隔离；
- Worker 能否访问其他 Worktree；
- Job Object `IsProcessInJob`；
- Worker 对 StateStore 的物理不可达。

## 故障

| 场景 | 状态 |
| --- | --- |
| 正常完成 | REAL_PASS |
| 超时 | NOT_RUN |
| 主动取消 | NOT_RUN |
| 强制终止 | NOT_RUN |
| 崩溃 | NOT_RUN |
| Supervisor 重启 | NOT_RUN |
| IPC 重复 | NOT_IMPLEMENTED |
| IPC 乱序 | NOT_IMPLEMENTED |
| IPC 丢失 | NOT_IMPLEMENTED |
| 重复 commit | NOT_VERIFIED |

## 结论

安全主链可用；生产故障恢复 **PARTIAL**。
