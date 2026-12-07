
# V1.0 BATCH-25 结果

## 生产 Orchestrator 多 Worker：TEST_PASS

新增 `tests/worker-orchestrator-multi.test.ts`：

- POST `/api/workers` 非 fixture 入口；
- 2 个项目并发创建 2 个 Worker Run；
- 两 Run 均 completed；
- WorkerRegistry 按 orchestrationId 归属；
- 2 个真实 Windows Worker，PID 不同；
- Project / Task / workspacePath 不同；
- 两 Worker 均执行 scripted Provider 并成功；
- Worker 状态 success。

此前按 `worker.runId` 过滤是错误：WorkerRegistry.runId 是内部执行 RunId，API RunId 在 orchestrationId。测试改为 orchestrationId 后通过。

## R26 / 默认并行

```text
串行：203/203 PASS
默认并行：202/203，1 fail
```

失败仍为 `orchestration-service` create 2161ms。  
未修改阈值/并发，R26 仍未修复。

## 未完成

- R26 根因修复；
- 2h Soak；
- 正式发布包；
- 外部四模型/Codex 认证执行；
- Dashboard 按钮自动化。
