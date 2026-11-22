
# V1.0 BATCH-27 结果

## 已完成

### 同一 Orchestration 多 Worker

BATCH-26 已修复 `/api/workers` concurrency 硬编码，并通过同一 orchestrationId 两个真实 Worker（重叠执行、不同 PID/workspace）。本批未重复开发。

### 生产 Fallback E2E（DeepSeek → Qwen）

运行 `scripts/v1-batch21-real-fallback-e2e.js`：

- DeepSeek 本地 HTTP 返回 500；
- 生产 Orchestrator 切换到 Qwen；
- 第二个真实 Worker 执行 Qwen；
- Run 最终 completed，Integrator 尝试并 passed；
- fallback_attempt 4 条（started/failed DeepSeek，started/succeeded Qwen）；
- Usage 1 条：Qwen，21 input / 9 output / 30 total，actual；
- WorkerId/RequestId/AttemptId 完整。

证据：

- `docs/evidence/v1-batch21-fallback-e2e.json`
- `docs/evidence/v1-batch27-fallback-e2e.txt`

## 默认并行 5 轮

- 第 1 轮（BATCH-26 末）：204/204 PASS。
- 第 2 轮：运行挂起（240s+），最后完成 R10 Cancel，未输出汇总；已终止。
- 第 3-5 轮未执行（第 2 轮挂起，避免无限等待）。

因此 5 轮未完成，R26 仍为 PARTIAL/BLOCKED，不能宣称稳定。

## 未完成

- R26 根因修复；
- 2h Soak；
- 正式发布包/SHA256/独立安装；
- 四模型 Fallback 全矩阵（仅 DeepSeek→Qwen 生产 E2E）；
- Dashboard 浏览器按钮自动化。

## 状态

同一 Orchestration 多 Worker：TEST_PASS  
Fallback DeepSeek→Qwen：TEST_PASS  
R26：BLOCKED/PARTIAL  
V1.0：未批准
