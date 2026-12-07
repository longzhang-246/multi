
# V1.0 BATCH-26：同一 Orchestration 多 Worker

## 生产修复

`POST /api/workers` 过去硬编码 `concurrency: 1`，同一 Run 无法并行。  
现改为：

```text
concurrency = clamp(body.concurrency || 2, 1, 4)
```

## 真实验收

新增 `tests/worker-orchestrator-same-run.test.ts`：

- 一个项目；
- 一个 Orchestration Run；
- 一个 Orchestrator；
- goal 用分号拆成两个任务；
- 同一 orchestrationId；
- concurrency=2；
- 产生 2 个真实 Windows Worker；
- 不同 TaskId / WorkerId / PID / workspacePath；
- 两 Worker 执行时间区间重叠；
- 两 Worker success；
- Run completed。

专项 1/1 PASS。

## 结论

BATCH-25 的“2 项目/2 Run”不等于同一 Orchestrator 多 Worker；本批已补上真正的同一 orchestrationId 多 Worker，并证明时间重叠。

## 测试

- 串行：204/204 PASS
- 默认并行：204/204 PASS（本次）
- R26 仍未修复；本次默认通过不代表稳定性修复。

## 未完成

- R26 create 超时根因；
- 2h Soak；
- 正式发布包/SHA256；
- 四模型 Fallback 全矩阵；
- Dashboard 浏览器按钮自动化。
