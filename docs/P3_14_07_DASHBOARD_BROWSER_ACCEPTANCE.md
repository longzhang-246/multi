
# P3-14-07 Dashboard 浏览器验收

## 环境

- Microsoft Edge Headless
- 本地 fixture server（临时 dataDir + 复制 dashboard）
- 无外部 API Key，无真实模型费用

## 发现并修复

缺陷：`dashboard/app.js` 的 `render()` 未调用 `renderCostModels()`，bootstrap 未调用 `loadCostHistory()` / `loadUsageDetails()`。

结果：Four-Model、Cost History、Usage Details 面板即使 API 有数据也显示 No usage/No history。

修复：

- `render()` 增加 `renderCostModels()`；
- bootstrap 增加 `loadCostHistory()`、`loadUsageDetails()`。

## 浏览器结果

- 页面正常打开；
- Today Cost = $0.3400；
- Unknown Cost Calls = 1；
- Four-Model：openai 1 call/$0.34，codex 1 call/unknown 1，deepseek/qwen 0；
- Cost History：2 days，month $0.4600；
- Usage Details：4 records，requestId/attemptId/usageStatus 显示；
- Model Routing：deepseek→openai，reason/priceImpact 显示；
- Price History：1 个版本，4 prices；
- 页面刷新（虚拟时间 8s）数据保留。

截图：

- `docs/evidence/dashboard-browser/dashboard-fixed.png`
- `docs/evidence/dashboard-browser/dashboard-fixed-dom.html`
- 修复前：`dashboard.png`

## 已知限制

- 月度预算文本未能加入 UI（API `monthlyBudget` 已存在）；页面当前显示 month cost，未显示 budget 百分比；
- 未做交互按钮自动化；
- 未做多分辨率截图。

## 测试

- JS 语法检查：PASS；
- 成本历史 API 专项：3/3 PASS；
- 串行全量（最近）：197/197 PASS；
- 默认并行（最近）：197/197 PASS（单次）。

## 状态

**REAL_PASS（浏览器加载/数据一致性）**  
月度预算 UI：PARTIAL
