
# V1.0 BATCH-27-R2 稳定性补充

## 生产修复

`WorkerSupervisor.terminate()`：

- exited 后仍按 hostPid 执行 taskkill；
- taskkill 等待有 2s 上限；
- 强制 SIGKILL workerPid/hostPid；
- 销毁 stdin/stdout/stderr；
- child.unref。

目的：防止 worker crash 后 SuspendedLauncher/worker-main 残留。

## 验证

- control-ipc-r10：4/4 PASS；
- control-ipc-r11：3/3 PASS，launcher 残留 0；
- worker-supervisor 单测：1/1 PASS；
- 串行全量：204/204 PASS。

## 默认并行 5 轮

未能完成：

- 第 1 轮：204/204 PASS；
- 第 2 轮：HANG（R10 后）；
- 修复后再次执行：第 1 轮 HANG 在 worker-supervisor，残留 worker-main；已终止。
- 后续轮次未继续无限等待。

R26 仍为 PARTIAL/BLOCKED：create 超时与并行 child 清理仍有未定位竞争。

## 未完成

- R26 5 轮连续通过；
- 2h Soak；
- 正式发布；
- 四模型全矩阵/外部 API。
