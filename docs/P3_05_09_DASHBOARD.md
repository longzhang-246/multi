# P3-05-09 Dashboard 交接时间线

## 增加

- 三 AI 状态/角色/metrics（Provider 独立 calls、tokens、cost、success）；
- 自主运行 `modelRoutes` 显示分配模型与原因；
- **模型交接历史**：
  - failedProvider；
  - failureType；
  - errorMessage；
  - Handoff ID；
  - checkpoint ID；
  - gitHead；
  - filesChanged 数量；
  - tests 数量；
  - unresolved；
- 保留任务、Review、Fixer、集成摘要；
- 保留 ConPTY 独立终端。

## 测试

Dashboard E2E：

```text
10/10
takeoverTimeline = true
```

证据：

- `docs/evidence/dashboard-test-report.json`
- `docs/evidence/dashboard-visual.png`

## 未完成

- 完整用户需求→Planner→Developer→Reviewer→Fixer→Tester→Integrator 时间轴图形化；
- 每个任务的精确耗时条带和接管前后费用对比图；
- 真实跨模型交接历史（当前只有同模型 timeout 接管）。
