# P3-14-03-R3 异常矩阵

## 方法

统一使用 `DeepSeek → Qwen` 方向，原 Provider 故障为**受控注入**，备用 Qwen 调用是真实 API。

| 异常 | 类型 | 结果 |
| --- | --- | --- |
| 空响应 | 受控注入 | REAL_PASS，接管 Qwen，commit 0abe3ec |
| 模型拒绝 | 受控注入 | Blocked，无 commit |
| HTTP 429 | 受控注入 | REAL_PASS，接管 Qwen，commit 1abc13b |
| HTTP 500 | 受控注入 | REAL_PASS，接管 Qwen，commit df9d60d |
| HTTP 502 | 受控注入 | REAL_PASS，接管 Qwen，commit 2d57d33 |
| HTTP 503 | 受控注入 | REAL_PASS，接管 Qwen，commit f5eeec0 |
| Provider 离线 | 受控注入 | REAL_PASS，接管 Qwen，commit 4434afa |
| 全部备用失败 | 受控注入 | Blocked，无 commit，Worktree 保留 |
| 非法 JSON | 受控注入 | REAL_PASS，接管 Qwen，commit 353dc52 |
| 截断响应 | 受控注入 | REAL_PASS，接管 Qwen，commit 17a0900 |

## 真实/注入区分

- **真实 API**：备用 Qwen 的 Worker/Review/Final/Integrator 调用；
- **受控注入**：原 DeepSeek 的错误（429/500/空/JSON/截断/离线/拒绝）；
- **单元测试**：文件校验、Review schema；
- **未做真实 HTTP 429/500 故障**：不得标为真实 API 故障。

## 安全

每个成功方向均经过：

- 文件校验；
- 真实测试；
- ReviewGate；
- Consensus；
- Final；
- Integrator；
- commit。

失败方向无 commit。
