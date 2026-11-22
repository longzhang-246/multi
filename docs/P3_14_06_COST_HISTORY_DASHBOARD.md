
# P3-14-06 成本历史与 Dashboard 扩展

## 实现

- `buildCostHistory(usages, now, days)`：
  - 按本地日聚合；
  - 每日 Provider/模型/Run 拆分；
  - 月度 totals；
  - unknown 独立。
- 价格历史：
  - `saveCostPolicyConfig` 在价格变更时追加 `config/cost-price-history.jsonl`；
  - 相同价格不重复追加；
  - 保留 source/effectiveAt/recordedAt。
- API：
  - `GET /api/costs/history?days=30`
  - `GET /api/cost-prices/history`
- Dashboard：
  - Cost History 面板；
  - 每日 calls/known/unknown/Provider；
  - Price History 版本列表。

## 测试

- 成本历史聚合；
- 未知成本独立；
- 价格相同不重复、变更追加；
- API 返回真实 Store 数据。

专项：3/3 PASS。

串行全量：197/197 PASS。  
默认并行：196/197，唯一失败为已冻结的 Orchestrator create 超时。

浏览器截图：NOT_RUN（无浏览器自动化环境）；API 与静态页面元素已检查，不能标 REAL_PASS。

## 文件

- `src/core/cost-report.ts`
- `src/core/cost-policy.ts`
- `src/server.ts`
- `dashboard/app.js`
- `dashboard/index.html`
- `tests/cost-history.test.ts`
- `docs/CODEX_HANDOFF_BACKLOG.md`
