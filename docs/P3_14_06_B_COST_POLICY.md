# P3-14-06-B 四模型成本控制与智能预算策略

## 状态

**PARTIAL**

已完成成本统计、四模型定价配置、预算预警/超限、模型锁定与成本感知路由引擎、切换记录和 Dashboard 展示。  
尚未把 `CostPolicy.chooseModel/switchModel` 接入 Orchestrator 的实际 `ExecutionRouter` 调用点，因此生产自动路由尚未闭环。

## 架构

```text
ProviderUsage
  → CostPolicy.report()
      ├── 四模型/Provider/Run/模型成本
      ├── unknown 成本独立计数
      ├── 每日/Provider/模型预算
      └── 50/80/100 可配置预警

ModelRegistry
  → CostPolicy.chooseModel()
      ├── manual / providerLocked / specified 不切换
      ├── 预算过滤
      ├── 能力 + 成功率 + 价格评分
      └── fallback 记录 priceImpact
```

## 四模型

统一纳入：

- deepseek
- openai（GPT）
- codex
- qwen

模型价格默认 **空配置**，不编造任何 API 价格；没有价格时 `estimateCost()` 返回 `undefined`，绝不按 0 美元处理。

配置文件：

```text
<baseDir>/config/cost-policy.json
```

价格字段：

```text
provider, model, inputPerMillionUsd, outputPerMillionUsd, source, effectiveAt
```

## API

```text
GET  /api/cost-policy
POST /api/cost-policy
GET  /api/costs
GET  /api/state      # 包含 costReport 与 costPolicy
```

## Dashboard

新增 Four-Model Cost / Budget 面板：

- 四模型调用次数；
- 已知成本；
- unknown 调用；
- 预算百分比；
- 预警数量。

顶部指标增加今日已知成本与未知成本调用。

## 测试

`cost-policy.test.ts`：6/6 PASS

覆盖：

- 四模型与 unknown 成本；
- 可配置 50/80/100 预警；
- 模型/Provider 预算与超限；
- manual/providerLocked 不自动切换；
- fallback 记录 from/to/priceImpact；
- 配置持久化与未知价格；
- `/api/cost-policy` GET/POST。

串行全量：

```text
# tests 185
# pass 185
# fail 0
```

默认并行：

```text
# tests 185
# pass 184
# fail 1
```

唯一失败仍是已冻结的 Orchestrator create 超时（约 2073ms），与本功能无关。

## 未完成

- Orchestrator 自动路由尚未接入 `CostPolicy`；
- 四模型切换记录尚未写入生产 `model_routes`；
- 月度成本趋势尚未单独提供；
- 价格来源只保存字符串，尚未做版本审计表。

## 文件

- `src/core/cost-policy.ts`
- `src/server.ts`
- `dashboard/app.js`
- `dashboard/index.html`
- `tests/cost-policy.test.ts`
- `docs/evidence/cost-policy-serial.txt`
- `docs/evidence/cost-policy-default.txt`
