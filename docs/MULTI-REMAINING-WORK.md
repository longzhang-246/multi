# Multi-AI Studio 剩余工作总清单

- 审计基线：`8342abe`
- 当前日期：2026-11-29
- 本文件只定义工作，不实施开发
- 最新考试状态：27 个执行单元，22 COMPLETED，5 BLOCKED，0 FAILED
- 全量回归证据：410/410（已提交日志；审计未重跑）

## 一、优先级与状态口径

- **P0**：阻塞 M1/M2，安全/正确性/正式验收必须完成。
- **P1**：M2 质量与可运营性必需。
- **P2**：M3 发布体验/长期维护。
- **依赖**：`→` 表示前置完成后才能开始。
- **验收**：必须可程序化/可审计，不接受“报告称完成”。

## 二、P0 剩余工作

### RW-001 完成 5 个 BLOCKED 执行单元的受控重考

- 状态：未完成
- 依赖：Provider 环境/协议修复
- 范围：qwen-turbo、codex-cli、WorkBuddy auto、WorkBuddy glm-5.1、Kimi k3
- 验收：
  1. 每个单元使用新 `taskId`/`examId`，旧记录保留；
  2. 每次请求/响应/错误/耗时落盘；
  3. 只允许一次受控重试，不无限调用；
  4. 最终状态为 COMPLETED 或 BLOCKED，并给出明确原因；
  5. 不用 Mock、不伪造 Token/费用。

### RW-002 打通考试记录与统一 Task/Run/Evidence

- 状态：未完成
- 依赖：RW-001、StateStore/Evidence
- 验收：
  1. 每个考试有真实 StateStore Task；
  2. 考试答案/产物有 Evidence ID；
  3. Resolver 可校验；
  4. 考试记录不可覆盖，可追溯到 Git HEAD；
  5. 失败记录保留。

### RW-003 BOSS 开发授权中心

- 状态：未完成
- 依赖：现有 ApprovalService、ManualPlan、StateStore
- 验收：
  1. 审批单 ID、需求 ID/版本、范围、禁止范围、预算、负责人、测试方案、回滚方案；
  2. 状态：DRAFT/ANALYZING/PROPOSAL_READY/PENDING_BOSS_APPROVAL/APPROVED/REJECTED/REVISION_REQUESTED/BLOCKED/EXECUTING/REVIEW/COMPLETED/CANCELLED；
  3. 未 APPROVED 不能创建正式开发 Run；
  4. 变更范围/需求/预算必须重新审批；
  5. BOSS 操作可审计；不得自动确认。

### RW-004 能力档案与调度/权限闭环

- 状态：未完成
- 依赖：RW-001、RW-002、AgentProfile/SettingsCenter
- 验收：
  1. 27 个执行单元有最新成绩；
  2. 55 个 AgentProfile 关联执行单元；
  3. 调度器能读取能力档案，但不能自动授予权限；
  4. BOSS 可设置允许/限制/禁止；
  5. 无成绩或 BLOCKED 不得被当作 0 分放行；
  6. 岗位推荐不自动任命。

### RW-005 真实 L3/L4/L5 可靠性收口

- 状态：部分完成，存在缺陷
- 依赖：Evidence L1/L2、Provider 适配
- 验收：
  1. 正确实现可获得有证据的 PASS；
  2. 明确缺陷可获得有证据的 REJECTED；
  3. 证据不足必须 BLOCKED；
  4. Qwen 结构化输出可按 Schema 解析，或正确阻塞；
  5. 双 AI 复核不能覆盖原始失败；
  6. 交叉复核记录完整请求/响应/Token；
  7. 410+ 测试通过，新增真实案例有证据。

### RW-006 Live Preview 真实成品预览

- 状态：未完成
- 依赖：Workspace/Preview 新模块、Server/UI、Git HEAD
- 验收：
  1. Web 页面真实构建/启动/可交互；
  2. Electron 应用真实启动；
  3. 图片/PPT/Excel 至少一种真实渲染；
  4. 状态：NOT_STARTED/BUILDING/STARTING/LIVE/BUILD_FAILED/RUNTIME_ERROR/STOPPED/REVIEW；
  5. 预览版本绑定任务/Agent/Git HEAD；
  6. 隔离，不访问正式数据库/Key；
  7. 可切换版本/回退；不能静态图片冒充。

### RW-007 Release/Rollback 发布中心

- 状态：未完成
- 依赖：RW-003、RW-004、RW-005、RW-006
- 验收：
  1. Release Manifest：版本、Git commit、Evidence、测试、审查、审批、预览版本；
  2. 未通过 L5/ BOSS 不可发布；
  3. 可回滚到上一个稳定版本；
  4. 发布/回滚有审计；
  5. 正式数据/正式版修改需单独审批。

## 三、P1 剩余工作

### RW-008 专项考试补齐

- 状态：部分完成
- 内容：
  - 空测试/假通过；
  - Evidence 伪造；
  - 正确实现误拒绝；
  - 长任务中断恢复；
  - 多 AI 交接；
  - 独立审查 L3/L4/L5；
  - 隐藏 BUG 行为 oracle；
  - 成品界面实际运行验收。
- 验收：每项有独立评分证据、真实执行、不能仅靠文本答案。

### RW-009 考试中心 UI 完整化

- 状态：部分完成（已有 27 行只读页面）
- 验收：
  1. 总览/成员/详情/雷达图/历史；
  2. 每项能力独立复考入口；
  3. BOSS 允许/限制/禁止；
  4. 区分模型/Agent/团队能力；
  5. 所有结果可追溯；
  6. Electron 冒烟通过。

### RW-010 岗位阈值校准

- 状态：部分完成
- 验收：
  - 用真实成绩校准；
  - 不因品牌/单一总分任命；
  - 主/辅岗位明确；
  - BOSS 确认前后状态分离。

### RW-011 重复模块收口

- 状态：未完成
- 验收：
  - review 系列统一接口；
  - approval/manual/rule 统一授权投影；
  - budget/quota 统一聚合；
  - 不删除历史兼容层；
  - 回归通过。

### RW-012 稳定性/Flake 修复

- 状态：存在缺陷
- 验收：
  - UI-05、JobKeeper 连续多次全量稳定；
  - 无端口/进程泄漏；
  - 失败日志可复现；
  - 不能靠放大超时掩盖。

### RW-013 API 鉴权矩阵

- 状态：待核实
- 验收：
  - 75 个路由逐项标注公开/会话/角色；
  - 越权测试；
  - `/api/exams` 等新路由纳入；
  - 无默认公开敏感数据。

### RW-014 正式安装版/正式数据核验

- 状态：待核实
- 验收：
  - 安装包来源/版本/HEAD 可追溯；
  - 不修改正式数据；
  - 安装版 smoke；
  - 与本仓库 HEAD 的差异清单。

### RW-015 统一数据 ID 与可追溯链路

- 状态：部分完成
- 验收：
  - requirement/project/task/run/evidence/review/exam/preview/release 统一 ID；
  - 不允许重复状态机；
  - 任意结果可反查需求与 Git HEAD。

## 四、P2 剩余工作

### RW-016 文档/版本单一索引

- 状态：部分完成
- 验收：唯一入口、历史归档、过期文档标记、审计证据索引。

### RW-017 费用/用量/性能可观测

- 状态：部分完成
- 验收：真实 Token/费用、未知价格不伪造、响应时间、失败率、预算告警。

### RW-018 分支/工作树治理

- 状态：存在重复
- 验收：活跃分支清单、冻结归档、禁止在新分支覆盖旧证据；不删除历史。

## 五、依赖关系

```text
RW-001 → RW-002 → RW-004 → RW-009/RW-010
RW-003 → RW-004 → RW-007
RW-005 → RW-007
RW-006 → RW-007
RW-008 → RW-009
RW-011/RW-012/RW-013 → M2
RW-014/RW-015/RW-017 → M3
```

## 六、里程碑映射

### M1：功能完整

必须完成：

```text
RW-001, RW-002, RW-003, RW-004, RW-005, RW-006, RW-007
```

当前：未达到。已存在大量组件，但 BOSS 授权、预览、发布、能力闭环仍缺。

### M2：质量达标

必须完成：

```text
M1 + RW-008, RW-009, RW-010, RW-011, RW-012, RW-013
```

验收：

- 27/27 明确状态，不再有未解释 BLOCKED；
- FACTS/证据可追溯；
- 410+ 全量稳定；
- Electron 真实验收；
- 无 False approve；
- 无自动任命/权限提升。

### M3：正式发布

必须完成：

```text
M2 + RW-014, RW-015, RW-016, RW-017, RW-018
```

验收：

- 可回滚 release manifest；
- 安装包与 HEAD 对应；
- 正式数据保护；
- BOSS 最终确认；
- 发布审计/回滚演练通过。

## 七、当前不能做的事

- 不能把 22/27 当作全员通过；
- 不能把 5 个 BLOCKED 当作 0 分；
- 不能自动任命岗位；
- 不能把考试中心只读页当正式审批；
- 不能把终端/计划预览当 Live Preview；
- 不能在没有 Release Manifest 的情况下发布。
