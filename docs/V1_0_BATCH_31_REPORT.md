
# V1.0 BATCH-31：最终验收状态

## 已完成

### R26 / 回归（继承 BATCH-30）

- 默认并行连续 5 轮：204/204 PASS
- 串行全量：204/204 PASS
- 无 HANG、无 launcher/jobkeeper 残留
- R26 CLOSED

### 发布候选包

- Build：PASS
- 包：`release/multi-ai-dev-console-v1.0.0-rc1.zip`
- SHA256：`ca1bb942a84ea31b7f12dd3e59cfa73d8532d967932a1529e495b91d69362086`
- 独立解压目录：`release/extract-test`
- 独立启动：`GET /` 200，9761 bytes
- `/api/health`：scripted available
- 停止后再次启动：`GET /` 200，`/api/state` 200

### 包内容

dist / dashboard / desktop / tools / package.json / package-lock.json / production node_modules

## 未完成 / 未通过

- **2h Soak：NOT_RUN**（本轮墙钟时间不足 7200s，未缩短冒充）
- 四模型 Fallback 全矩阵：PARTIAL（已有 DeepSeek→Qwen 生产 E2E）
- GPT→Qwen、Qwen→DeepSeek、Codex→GPT、全失败、预算不足、providerLocked、循环保护：NOT_RUN
- Dashboard 浏览器真实点击：NOT_RUN（API 控制已通过）
- 崩溃恢复 2h 场景：NOT_RUN
- 正式发布（非 RC）：NOT_RUN

## 状态

- R26：REAL_PASS
- Worker 生命周期/多 Worker：TEST_PASS
- Fallback DeepSeek→Qwen：TEST_PASS
- Dashboard 基础：REAL_PASS
- 发布候选包：REAL_PASS（独立启动冒烟）
- 2h Soak：NOT_RUN
- V1.0：**NOT APPROVED**

## 证据

- `docs/evidence/v1-batch31/release-smoke.txt`
- `docs/evidence/v1-batch31/release-sha256.txt`
- `docs/evidence/v1-batch30-lock-01..05.txt`
- `docs/evidence/v1-batch30-serial.txt`
