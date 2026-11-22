# P3-14-07 Dashboard 浏览器验收（FINAL）

## 环境

- Microsoft Edge Headless（真实浏览器）
- 本地 fixture server：临时 dataDir + 复制 dashboard
- 无外部 API Key，无真实模型费用
- 1920x1080 / 1440x900 / 1366x768 / 1024x768

## 修复的前端缺陷

`dashboard/app.js`：

- `render()` 未调用 `renderCostModels()`；
- bootstrap 未调用 `loadCostHistory()` / `loadUsageDetails()`；
- 导致 API 有数据时 Four-Model、Cost History、Usage 仍显示 No usage/No history。

修复后所有面板读取真实 API。

## 新增/完善

- Monthly Budget 面板：
  - Limit / Used / Remaining / Unknown calls；
  - 进度条与百分比；
  - 未配置时显示 `Monthly budget not configured`。
- Usage Details：
  - workerId、agentId；
  - input/output/total tokens；
  - cost（unknown 显示 unknown）；
  - requestId/attemptId；
  - usageStatus、createdAt；
  - 长 ID 省略与 title。
- 响应式 CSS：
  - 1920/1440 四列预算卡片；
  - ≤1100px 两列；
  - ≤640px 单列。

## 浏览器结果

| 检查 | 结果 |
| --- | --- |
| 页面打开 | PASS |
| Today Cost | $0.3400 |
| Unknown Cost Calls | 1 |
| Four-Model | openai 1/$0.34；codex 1/unknown 1 |
| Monthly Budget | $5.00 / used $0.4600 / remaining $4.5400 / 9.2% |
| Cost History | 2 days |
| Usage Details | 4 records；worker-demo、req-u4、att-u4 |
| Model Routing | deepseek→openai，reason/priceImpact |
| Price History | 1 版本，4 prices |
| 刷新后数据 | 保留 |
| 1920/1440/1366/1024 布局 | 无重叠/横向溢出 |

DOM 一致性：12 项检查全部 true（见 browser-test-results.txt）。

## 证据

```text
docs/evidence/dashboard-final/
  desktop-full.png
  desktop-cost.png
  usage-details.png
  monthly-budget.png
  responsive-1366.png
  responsive-1024.png
  dashboard-dom.html
  browser-test-results.txt
```

## 未完成

- 按钮点击自动化：NOT_RUN（无 Playwright/CDP driver）；
- API 失败/空数据注入：NOT_RUN；
- 默认并行仍可能存在已知 create 超时。

## 状态

**REAL_PASS（浏览器加载、数据一致性、多分辨率布局）**  
按钮交互/错误注入：NOT_RUN

## Worker Dashboard（本轮补充）

- 真实 Worker fixture（OS 子进程）通过 `/api/workers` 创建；
- Dashboard 显示 Total/Running/Success/Failed/Cancelled/Abnormal；
- PID/hostPid/provider/model/run/task 显示；
- CPU/RSS/Job 不可用明确显示 unavailable；
- pause/resume/cancel API 实测通过；
- 取消后重启同一 dataDir 仍查询到 cancelled worker 和 result；
- 截图：worker-dashboard.png、worker-dashboard-cancelled.png；
- DOM：worker-dashboard-dom.html、worker-dashboard-cancelled-dom.html；
- 证据：worker-test-results.txt。