# V1.0 BATCH-32：后台 Soak 已启动

## 本轮实际完成

- 新增独立后台 Soak Runner：
  - `scripts/soak-runner.js`
  - `scripts/start-soak.js`
  - `scripts/soak-status.js`
  - `scripts/soak-stop.js`
- 短跑验证：15s/5s 完成，3 runs，3 completed，7 workers，1 Pause/Resume/Cancel。
- 正式 7200 秒后台 Soak 已启动：
  - PID：11356
  - 开始时间：2026-11-22T13:53:02.694Z
  - 数据目录：`runs/soak-2026-11-22T13-53-02-632Z`
  - 状态：RUNNING
  - 首条监控：60s，1 run completed，2 workers seen，Pause/Resume/Cancel=1，RSS 50MB，EventLoop mean 31.24ms
  - 日志：`runs/soak-2026-11-22T13-53-02-632Z.out.log`
  - 错误日志：同目录 `.err.log`
- 状态查询：`node scripts/soak-status.js`
- 停止：`node scripts/soak-stop.js`

## 未完成

- 7200 秒尚未运行完成（当前 60/7200）。
- 四模型 Fallback 全矩阵未完成。
- Dashboard 浏览器真实点击未完成。
- 正式发布包与最终 SHA256 未生成。
- 全量回归未在本批最终代码上重跑。

## 状态

- 后台 Soak：RUNNING（不得提前视为 PASS）
- V1.0：NOT APPROVED
- 当前 HEAD：10fbe9c（Soak 启动器提交后）
