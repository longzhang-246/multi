
# V1.0 BATCH-28：Worker 清理根因修复

## 生产修复

`WorkerSupervisor.terminate()`：

- 不再在 `exited` 后直接 return；
- hostPid 存在时始终 taskkill /T /F；
- taskkill 等待上限 2s；
- 强制 SIGKILL workerPid/hostPid；
- 销毁 stdin/stdout/stderr；
- child.unref；
- 清理 pending Promise。

根因：worker crash 后 exited=true，旧 terminate 直接返回，SuspendedLauncher + worker-main 残留，测试进程挂起。

## 专项

- control-ipc-r10 4/4
- control-ipc-r11 3/3
- worker-supervisor 1/1
- 清理后 SuspendedLauncher 残留 0

## 5 轮默认并行

| 轮 | 结果 |
| --- | --- |
| 1 | 202 pass / 2 fail |
| 2 | 201 pass / 3 fail |
| 3 | 203 pass / 1 fail |
| 4 | 203 pass / 1 fail |
| 5 | HANG 在 jobkeeper.test.js（无 launcher 残留），终止 |

失败包括：
- orchestration-service create 超时（2.2s）；
- 并行下 git init/rev-parse 失败；
- integrator race 失败；
- 第 5 轮 jobkeeper 挂起。

未达到 5/5。R26 仍 PARTIAL/BLOCKED；Worker launcher 清理问题已修复，但更广的测试进程/子进程竞争未解决。

## 串行

204/204 PASS。

## 未完成

- R26 5 轮；
- 2h Soak；
- 正式发布；
- 四模型全矩阵。
