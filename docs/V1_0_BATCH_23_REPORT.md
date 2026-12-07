
# V1.0 BATCH-23 结果

## 多 Worker 真实 HTTP

新增 `tests/worker-multi-http.test.ts`，PASS：

- 4 个真实 OS Worker（含 1 个 crash fixture）；
- 不同 Project / Run / Task / artifactDir；
- 不同 PID（PID 不重复断言通过）；
- pause A 不影响 B/C；
- cancel B 不影响 C；
- crash 独立进入 abnormal_exit/failed；
- 重启同一 dataDir 后 4 条历史记录仍在，状态为 cancelled/abnormal。

## R26 / 默认并行

连续 3 次默认并行：

```text
run01: 201 pass / 1 fail
run02: 202 pass / 0 fail
run03: 201 pass / 1 fail
```

失败均为 `orchestration-service.test.ts` 的 `create should return immediately`（2132ms / 2338ms）。  
未修改阈值/并发，不宣称 R26 修复。

## 测试

- 多 Worker 专项：1/1 PASS
- 最新默认并行：1/3 通过（真实数据）
- 串行最近：201/201 PASS

## 未完成

- R26 根因修复；
- 2h Soak；
- 正式发布包；
- 外部四模型 / Codex 认证模型执行；
- Dashboard 按钮点击自动化。

## 状态

PARTIAL。多 Worker 隔离 REAL_PASS；R26 仍未修复。
