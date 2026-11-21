# IPC 测试计划

## 真实 IPC（真实 WorkerHost）

- heartbeat 与 task.result 并发；
- heartbeat 与 pause/resume 并发；
- 同一 requestId 发送两次；
- sequence 乱序；
- sequence 重复；
- 消息延迟；
- 消息丢失（丢弃一条 stdout 行）；
- ACK 丢失（不写 ack）；
- Worker 重复发送 result；
- Supervisor kill/restart 后恢复。

## 模拟/单元

- 协议 schema；
- sequence 每通道；
- 幂等键；
- 终态不回退；
- 重复 StateStore 写入。

## 区分

- REAL：真实子进程/真实 stdout/真实 kill；
- SIMULATED：内存 fake transport；
- 不得把 SIMULATED 标成 REAL。

## 验收

- 无重复执行；
- 无重复 commit；
- 无 Completed 回退；
- 丢包/ACK 丢失可安全 Blocked；
- 其他任务不受影响。
