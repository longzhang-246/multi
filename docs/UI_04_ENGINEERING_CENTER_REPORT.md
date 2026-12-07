# UI-04 工程经验与执行记录中心 V1.0 报告

- 基线：`feature/ui-v1.3-ai-workspace` @ `db5afcf`
- 开发分支：`feature/ui-v1.4-engineering-center`
- 最终提交：`7574de0`（报告提交后更新为最终 HEAD）
- 独立 Worktree：`E:\codex\Multi-AI-Studio-ui04`
- 工作区：提交后 CLEAN
- 仅使用 Scripted Provider；未调用真实付费模型
- UI-01/UI-02/UI-03、T001–T006 未重做

---

## 1. 实际修改文件

```text
dashboard/index.html
dashboard/engineering.js
dashboard/engineering.css
dashboard/management.js
dashboard/rules.js
src/core/engineering-rules.ts
src/server.ts
scripts/ui-04-engineering-check.js
scripts/ui-04-engineering-fixture.js
tests/ui04-engineering.test.ts
package.json
docs/evidence/ui-04-engineering-center/
docs/UI_04_ENGINEERING_CENTER_REPORT.md
```

后端只补了 UI 所需的最小动作，没有重构规则引擎：

- `submitRuleReview`
- `rejectRule`
- `POST /api/rules/rules/:id/(approve|review|reject)`
- P0/P1 缺陷进入 `verified` 前必须有 `resolution`

---

## 2. 页面功能

独立“工程经验”页面，采用：

```text
总览 → 分类列表 → 右侧详情抽屉
```

包含：

- **总览**：错误总数、已解决、生效规则、待审批、未关闭缺陷、规则命中；优先问题提示；最近经验；生效规则。
- **错误记录**：搜索、严重程度/处理状态/来源筛选、时间/严重度/复现排序、详情、解决方案、证据、关联规则/任务。
- **工程规则**：ACTIVE/DRAFT/PENDING_REVIEW/DEPRECATED、Hard/Manual、来源、适用范围、版本记录、新建、提交审核、批准、拒绝。
- **人工审批**：规则审批 + 任务审批，风险、原因、关联任务、批准/拒绝、历史。
- **工程缺陷**：P0–P3、门禁提示、状态、负责人、修复方案、验证证据。
- **执行追溯**：规则读取、规则命中、阻断、任务关联。
- **高级技术字段**默认折叠在详情抽屉 `<details>` 中。

旧 `rulesCenter` 保留但隐藏，避免删除 T004 已有代码；新页面取代其导航入口。

---

## 3. API 接入

复用：

```text
GET  /api/rules
GET  /api/state
POST /api/rules/errors
POST /api/rules/import
POST /api/rules/rules
POST /api/rules/approvals/:id/:approve|deny
PATCH /api/rules/defects/:id
POST /api/rules/conflicts/:id/resolve
GET  /api/rules/hits
POST /api/approvals/:id/decision
```

本次最小新增：

```text
POST /api/rules/rules/:id/approve
POST /api/rules/rules/:id/review
POST /api/rules/rules/:id/reject
```

所有数据来自 `EngineeringRuleCenter` 与 StateStore；没有假数据、固定统计或前端伪造审批。

---

## 4. 错误记录证据

- 6 个不同来源的错误：DeepSeek/Codex/OpenAI/Qwen/用户/来源不明；
- 页面搜索、来源/严重程度/状态筛选；
- 新增错误；
- 导入历史 JSON；
- 错误详情抽屉展示根因、影响、解决方案、证据、技术 ID；
- 关联任务可跳转到开发工作区（E2E 已验证 hash 跳转）。

截图：

```text
error-detail.png
light-1280x800.png
```

---

## 5. 规则管理证据

- 规则状态/类型/来源/范围/版本；
- 新建规则；
- 待审核规则批准、拒绝（真实 POST）；
- 规则冲突的批准/拒绝裁决；
- 审批与规则状态刷新后保持一致。

截图：

```text
rules.png
```

---

## 6. 审批证据

- 任务人工审批真实显示；
- 点击批准后真实调用 `/api/approvals/:id/decision`；
- `interaction.json` 记录流程成功；
- 刷新和第二个 Electron 进程仍读取服务端状态。

截图：

```text
approvals.png
```

---

## 7. 缺陷证据

- P0/P1/P2/P3 均展示；
- P0/P1 门禁文案：“P0/P1 缺陷尚未验证，新任务会被门禁阻止”；
- 后端测试证明：P0/P1 未提供 resolution 时直接 verified 会抛错；
- UI 验收通过会携带 resolution；
- 缺陷详情含原因、修复方案、负责人、证据。

截图：

```text
defect-detail.png
```

---

## 8. 规则命中 / 读取证据

真实 fixture 通过 `EngineeringRuleCenter.selectRules/check` 生成：

```text
规则读取 8 次
规则命中 1 次
规则阻断 1 次
```

页面“执行追溯”分栏展示规则命中与读取，包含任务关联。

截图：

```text
trace.png
```

---

## 9. 17 项 Electron 验证

| # | 项目 | 结果 |
| --- | --- | --- |
| 1 | 工程经验总览 | PASS |
| 2 | 错误新增 | PASS |
| 3 | 错误搜索/筛选 | PASS |
| 4 | 历史错误导入 | PASS |
| 5 | 工程规则查看 | PASS |
| 6 | 新建规则 | PASS |
| 7 | 规则审批 | PASS |
| 8 | 规则拒绝 | PASS |
| 9 | 规则冲突裁决 | PASS |
| 10 | P0–P3 缺陷展示 | PASS |
| 11 | P0/P1 门禁展示 | PASS |
| 12 | 缺陷修复/验证 | PASS |
| 13 | 规则命中记录 | PASS |
| 14 | 规则读取记录 | PASS |
| 15 | 错误跳转关联任务 | PASS |
| 16 | 刷新后数据一致 | PASS |
| 17 | 重启 Electron 后数据一致 | PASS（独立第二个 Electron 进程） |

`restart.json`：

```json
{ "ok": true, "persisted": true }
```

---

## 10. Electron 截图

```text
docs/evidence/ui-04-engineering-center/
  overview.png
  error-detail.png
  rules.png
  approvals.png
  defect-detail.png
  trace.png
  light-1280x800.png
  dark-1280x800.png
  light-1440x900.png
  dark-1440x900.png
  light-1920x1080.png
  dark-1920x1080.png
  restart-persisted.png
  interaction.json
  restart.json
```

脚本对 1280/1440/1920 与浅/深主题断言无横向溢出；操作按钮均可见。

![工程经验总览](E:/codex/Multi-AI-Studio-ui04/docs/evidence/ui-04-engineering-center/overview.png)

![深色 1440](E:/codex/Multi-AI-Studio-ui04/docs/evidence/ui-04-engineering-center/dark-1440x900.png)

![规则管理](E:/codex/Multi-AI-Studio-ui04/docs/evidence/ui-04-engineering-center/rules.png)

![缺陷详情](E:/codex/Multi-AI-Studio-ui04/docs/evidence/ui-04-engineering-center/defect-detail.png)

---

## 11. 测试结果

```text
npm run build = PASS
npm test = 247/247 PASS
npm run ui04:test = PASS
```

- 原有 245 项全部通过；
- 新增 2 项后端专项测试：规则审核/拒绝持久化、P0/P1 缺陷验证门禁；
- UI-04 Electron 使用 Scripted Provider 和隔离数据目录，真实启动 Electron，不是单元测试冒充 E2E。

证据：

```text
docs/evidence/ui-04-engineering-center/full-test.txt
docs/evidence/ui-04-engineering-center/ui04-check.log
docs/evidence/ui-04-engineering-center/interaction.json
```

---

## 12. 新发现问题

### P0/P1

无。

### P3

- 旧 T004 `rulesCenter` 仍在 DOM 中但隐藏，作为回退入口保留；建议后续版本删除，避免死代码。
- 页面直接带 `#engineeringCenter` 冷启动时，既有 management 初始化可能先落到首页；正常侧栏导航与 E2E 已验证。已记录，不影响主流程。
- 本轮只使用 Scripted Provider，未验证真实 Provider 的视觉流程（按任务安全要求）。

---

## 13. 未完成事项

- 不启动 UI-05；
- 未调用真实 DeepSeek/OpenAI/Qwen/Codex；
- 未修改 main、Soak、T003、T006 预算状态机、正式预算政策、65/70/75 阈值、Fallback 核心。

---

## 14. 最终验收结论

```text
UI-04 = DONE
```

工程经验总览、错误记录、规则管理、人工审批、P0–P3 缺陷、P0/P1 门禁、规则读取/命中、任务追溯、深浅主题与三尺寸 Electron 验收均通过；全量测试 247/247 PASS，工作区提交后 CLEAN。
