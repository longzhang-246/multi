# P3-14-04-B 实现

## WorkerHost

- `WorkerSupervisor` 启动 SuspendedLauncher；
- `isolateEnv` 只传当前 Provider Key + 必要系统变量；
- `executeTask` 通过 JSONL 发送任务；
- Worker 内部创建 `TaskExecutor`；
- TaskExecutor ports 完成文件、测试、commit、usage、checkpoint；
- Host 写 Run/TestResult/Usage/日志；
- Worker PID 写入 Run。

## 模式

```text
MDC_WORKER_MODE=inprocess  (默认)
MDC_WORKER_MODE=worker
```

未设置时仍走原 inprocess。

## 协议

已有：

- init/ready；
- heartbeat；
- task.progress/usage/result/error；
- cancel/pause/resume/shutdown。

缺：

- sequence 乱序检测；
- requestId 幂等去重；
- 丢失消息恢复；
- Supervisor 重启恢复。
