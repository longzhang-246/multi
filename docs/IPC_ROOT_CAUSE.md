# IPC 根因报告

## 基线

```text
HEAD = c899b10
```

## 当前实现

- Host → Worker：`send()` 生成 `id`，写入 stdin；无 requestId/sequence/ACK。
- Worker → Host：`send()` 使用**全局递增 sequence**，heartbeat/result/pause 共用。
- Host `handleMessage()`：
  - heartbeat 直接改 `status/phase`；
  - result/pause/resume 按 `requestId || id` 找 pending；
  - `seenResults` 只防同 id 重复 resolve；
  - 没有按通道 sequence。

## 失败时序

```text
t0 heartbeat 发出 sequence=10
t1 task.result 发出 sequence=9
t2 heartbeat 到达，host 记录 lastSequence=10
t3 task.result 到达，被判定 sequence=9 < 10 丢弃
→ pending 超时，任务挂起
```

pause/resume 同理：heartbeat 推进全局 sequence 后，控制响应被误判旧消息。

## 真正根因

1. **混合消息共用一个 sequence**；
2. Host 没有按 channel 维护 sequence；
3. 没有 ACK/重传，无法区分丢包与乱序；
4. 控制响应没有独立 requestId 语义；
5. 结果去重只按 id，不按 task/结果身份持久化；
6. 没有持久化 inbox/outbox，Supervisor 重启无法恢复。

## 结论

上一轮严格丢弃全局 sequence 的方案是错误方向，已回退。  
正确方向是 **channelized sequence + requestId + ACK + 持久化队列**。
