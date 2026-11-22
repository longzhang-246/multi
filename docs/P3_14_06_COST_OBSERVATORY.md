# P3-14-06 成本可观测性

## 背景

P3-14-04 稳定性专项暂时冻结，选择不依赖 R26/C-01 的独立任务：成本可观测性。

此前系统只有原始 `usage` 列表和客户端 provider 卡片，缺少：

- 按本地当天聚合；
- 按 Provider / Run / 模型拆分；
- unknown 成本调用计数；
- 当日预算剩余额度；
- Dashboard 可见汇总。

## 实现

新增 `src/core/cost-report.ts`：

- `CostBucket`：calls / knownCostUsd / unknownCalls；
- `buildCostReport(usages, config, now)`；
- 仅统计本地当天；
- 未知成本单独计入 `unknownCalls`，绝不按 0 成本伪装；
- 输出 providers / runs / models 聚合；
- 输出每日预算使用量、剩余量、百分比和 unknown 调用数。

新增 API：

```text
GET /api/costs
```

同时将 `costReport` 加入 `/api/state`，Dashboard 顶部新增：

- Today Cost
- Unknown Cost Calls

## 测试

- 纯函数：本地当天过滤、Provider/Run/模型聚合、unknown 计数、预算剩余；
- HTTP：`GET /api/costs` 与 `GET /api/state.costReport`。

专项：

```text
# tests 2
# pass 2
# fail 0
```

串行全量：

```text
# tests 179
# pass 179
# fail 0
```

默认并行：

```text
# tests 179
# pass 179
# fail 0
```

## 文件

- `src/core/cost-report.ts`
- `src/server.ts`
- `dashboard/app.js`
- `dashboard/index.html`
- `tests/cost-report.test.ts`
- `docs/evidence/cost-observatory-serial.txt`
- `docs/evidence/cost-observatory-default.txt`

## 边界

未修改 AuditContext、Store、Lease、ProjectLog、R26 诊断证据或默认测试配置。
