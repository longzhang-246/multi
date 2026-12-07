# P3-03 三 AI Dashboard

Dashboard 新增“**三 AI 指挥台**”：

- GPT：唯一总指挥，显示真实 `configured/available/authenticated` 状态与 Blocked 原因；
- DeepSeek：执行 Agent，显示真实在线状态、当前任务、阶段、usage/费用、测试结果；
- Codex：执行 Agent，显示登录状态、额度需实测、任务/阶段/测试；
- 三者使用不同身份样式；
- 保留现有 ConPTY 独立终端、后台 Run、审批、日志、DAG/Review/Fixer 面板；
- 不使用假鼠标指针。

当前真实状态：

```text
GPT     = 未配置 / Blocked
DeepSeek= online
Codex   = 已登录 / 额度需实测
```

Dashboard 测试从 7 项增加到 8 项，新增：

```text
threeAiPanel = true
```

截图：`docs/evidence/dashboard-visual.png`
报告：`docs/evidence/dashboard-test-report.json`
