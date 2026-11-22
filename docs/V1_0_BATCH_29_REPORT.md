
# V1.0 BATCH-29：三个并行稳定性根因

## 1. Worker 进程树清理

已在 b455145 提交：

- exited 后仍 taskkill；
- SIGKILL worker/host；
- 销毁 stdio；
- 专项无 launcher 残留。

## 2. JobKeeper 关闭

生产修复 `JobKeeperClient.close()`：

- 发送 exit 后有界等待子进程 exit；
- 超时 kill；
- 销毁 stdin/stdout/stderr；
- 不再只依赖 unref 定时器。

jobkeeper 专项 3/3 PASS。

## 3. 并行 Git

BATCH-29 五轮中未再出现 git init/rev-parse 失败；保留现有 fixture 隔离，未对生产 Workspace 做无证据改动。

## 4. create 超时

仍失败：

```text
5/5 轮均 create should return immediately
2.20–2.30s
```

已确认 service 实际执行毫秒级，延迟在 HTTP 请求/同进程 Event Loop 调度侧；未找到安全的生产修复，未修改阈值/并发。

## 5 轮默认并行

| 轮 | 结果 |
| --- | --- |
| 1 | 203/204，create fail |
| 2 | 202/204，create fail + suspended-launcher 失败 |
| 3 | 203/204，create fail |
| 4 | 203/204，create fail |
| 5 | 203/204，create fail |

5 轮全部完成，无 HANG；但 create 每轮失败，不能关闭 R26。

## 串行

204/204 PASS。

## 未完成

- create 2.2s 根因修复；
- R26 5 轮全通过；
- 2h Soak；
- 正式发布。
