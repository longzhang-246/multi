# UI-05-P2-01 预算参数可视化管理与安全编辑报告

- 基线：`feature/ui-v1.5-agent-permission-closure` @ `253c021`
- 分支：`feature/ui-v1.5-budget-settings`
- Worktree：`E:\codex\Multi-AI-Studio-ui05-budget`
- 最终 HEAD：`09e35c2`
- 工作区：提交后 CLEAN
- 隔离环境 + Scripted Provider；未调用真实付费模型

---

## 1. 修改文件

```text
src/core/budget-settings.ts       预算写入、校验、默认恢复、变更审计
src/server.ts                     /api/settings 预算数据、PATCH budget、reset
dashboard/index.html              预算编辑弹窗、历史、Provider/Agent 消耗
dashboard/settings.css            预算页面视觉
dashboard/settings.js             预算渲染、确认/取消、恢复默认、非法值处理
tests/ui05-budget-settings.test.ts 3 项专项测试
scripts/ui-05-budget-check.js     Electron 预算验收
docs/evidence/ui-05-p2-01-budget-settings/
```

未修改 BudgetManager 核心、T006 预算状态机、65/70/75、Agent 权限、Fallback、ReviewGate、Provider 路由。

---

## 2. 预算设置页面

真实展示：

- 单任务预算；
- 每日预算；
- 今日已消耗 / 剩余；
- 今日调用数；
- 账本总消耗；
- Provider 消耗；
- Agent 消耗；
- 最近费用记录；
- 预算变更历史；
- 预算超限提醒；
- 恢复默认按钮。

![预算设置](E:/codex/Multi-AI-Studio-ui05-budget/docs/evidence/ui-05-p2-01-budget-settings/budget-raised.png)

![预算变更历史](E:/codex/Multi-AI-Studio-ui05-budget/docs/evidence/ui-05-p2-01-budget-settings/budget-history.png)

---

## 3. 安全编辑

- 弹窗展示当前值和新值；
- 必须填写修改原因；
- 后端校验有限数字、正数、上下限；
- 空值/0/负数/NaN/Infinity 拒绝；
- 单任务预算不得高于每日预算；
- 原子写 `config/budget.json`；
- `data/budget-audit.json` 保存操作人、时间、原值、新值、原因；
- “恢复默认”也写入审计；
- 无原因时服务端在写入前拒绝，不会出现写成功但返回错误；
- 不使用 localStorage。

---

## 4. 与 BudgetManager 联动

所有预算修改写入真实 `config/budget.json`：

- `BudgetManager.fromStore` / `loadBudgetConfig` 在后续 Run 读取新配置；
- 提高预算后，原先达到旧上限的任务可继续；
- 降低预算后，`>=` 边界阻断；
- 父子/多级续接任务按 `parentTaskId` 共享同一 budget 边界；
- Usage/Cost 账本不清零；
- `blockUnknownPrice`、T006 状态机、ReviewGate 不变；
- Budget 阻断仍是 Task Blocked / Run failed，不触发 Retry/Fallback（沿用 T006 验收）。

专项测试：

```text
tests/ui05-budget-settings.test.ts
  - 修改持久化 + 审计 + 非法值拒绝
  - 修改后 BudgetGuard 实际生效（>=）
  - 父子续接共享新边界
```

---

## 5. Electron 实际验收

```text
打开设置 → 运行、预算与权限
预算页面展示真实数据
调整预算 → 显示原值/新值 → 确认
取消 → 后端不变
输入 0 → HTML/服务端拒绝，配置不变
提高 2/5 → 3/8 → 页面实时更新
恢复默认 2/5
再次调整 3/8
刷新保持
第二个 Electron 进程重启后 3/8 保持
```

重启证据：

```json
{
  "ok": true,
  "maxCostPerTask": 3,
  "dailyCostUsd": 8,
  "history": 3
}
```

浅色/深色、1280×800 / 1440×900 / 1920×1080 均通过矩阵截图。

---

## 6. 测试结果

```text
npm run build = PASS
npm test = 267/267 PASS
```

- 基线原有 264 项全部通过；
- 新增 3 项预算专项测试。

证据：

```text
docs/evidence/ui-05-p2-01-budget-settings/full-test.txt
docs/evidence/ui-05-p2-01-budget-settings/interaction.json
docs/evidence/ui-05-p2-01-budget-settings/restart.json
```

---

## 7. 新发现问题

无新增 P0/P1。

观察项（P3）：

- 预算编辑目前只开放单任务/每日预算和调用上限，未开放 Run/Model 级高级上限；
- 恢复默认值依据当前环境默认配置（环境变量可影响），页面会显示实际恢复值；
- 预算变更历史目前最多保留最近 200 条。

---

## 8. 未完成事项

- 本批不启动 P2-02、UI-06；
- 未调用真实付费模型；
- Electron 自动更新、完整人工计划编辑仍属于 UI-05 其他未完成项。

---

## 9. 结论

```text
UI-05-P2-01 = DONE
```

预算参数从 UI 修改、后端校验、持久化、审计、BudgetManager 生效、重启一致与 Electron 交互均已验证；未发现“前端显示成功但后端仍用旧预算”的问题。

UI-05 整体仍为 PARTIAL，原因是自动更新安装等其他非预算项，不在本批范围。
