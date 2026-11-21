# IPC 架构决策

## 决策

采用 **三通道 + 每通道 sequence + requestId 幂等 + ACK + 持久化 outbox/inbox**。

## 理由

- 单一全局 sequence 已被真实竞争证明不可用；
- heartbeat 高频，不能与任务结果共享顺序；
- 控制响应必须与请求 requestId 绑定；
- ACK/重试是可靠性必需，不是可选；
- 内存 pending 不足以支撑 Supervisor 重启。

## 不采用

- 直接丢弃旧 sequence；
- 只靠 `seenResults` 去重；
- 用内存 Map 冒充持久化；
- 用单一 `jobStatus` 字段冒充 OS Job；
- 用 sleep/echo Worker 冒充 Provider Worker。

## 需要修改

- `WorkerSupervisor`：channel state、outbox、ACK、重传；
- `worker-main`：每通道 sequence、result cache、ACK；
- `AgentRuntime`：终态保护、result 唯一写入；
- `StateStore`：inbox/outbox/journal；
- 测试：真实 IPC kill/loss。

## 风险

- 重复执行/commit；
- ACK 丢失导致重发；
- 持久化写失败；
- Supervisor 重启不一致。

## 实施顺序

1. 协议/schema；
2. channel 状态；
3. ACK/幂等；
4. 持久化；
5. 真实故障测试；
6. 全量回归。

本阶段只设计，不实施。
