# Multi-AI Studio 1.0 工程实施准入标准

- 基线：`5e4d990`
- 审核分支：`audit/arch-review-002-20261129`
- 性质：GATE 2 标准，不开放开发
- 当前正式准入：0 个模块

## 一、准入判定

一个模块要进入正式开发，必须同时满足：

| 项 | 要求 | 证据 |
|---|---|---|
| G1 | GATE 1 已冻结需求基线 | BOSS 签字/批准记录 |
| G2 | 模块依赖无环 | DAG 拓扑排序 |
| G3 | 技术方案已审核 | L2 方案 + GPT/BOSS 审查 |
| G4 | 复用范围明确 | 现有文件/模块清单 |
| G5 | 输入/输出/负责人明确 | Task/Run + 唯一 owner |
| G6 | 能力符合岗位 | 执行单元成绩 + BOSS 授权 |
| G7 | BOSS 开发授权 | Approval ID |
| G8 | 测试/验收方案 | 自动化+真实证据计划 |
| G9 | 风险/预算/回滚 | 预算行、风险登记、回滚方案 |

缺一项 → 模块不得开始正式开发。

## 二、模块准入矩阵

| 模块 | 当前判定 | 可复用代码 | 必须输入 | 必须输出 | 主阻塞 |
|---|---|---|---|---|---|
| M01 BOSS/需求 | BLOCKED | approvals, manual-plans, store | L1 基线、需求版本规则 | 授权单/审批状态 | G1；无 12 状态授权实体 |
| M02 GPT 总指挥 | BLOCKED | gpt-supervisor, gpt-reviewer, review-consensus | 组织/任务/能力 | 计划/派单/验收记录 | L3/L4 缺陷；角色边界 |
| M03 能力考试 | CONDITIONAL | ai-exam, exam-center-view, inventory | 能力控制需求、5 BLOCKED 决策 | 成绩/团队能力/UI | BOSS 未批；考试 UI/5 BLOCKED |
| M04 组织岗位 | BLOCKED | types/Team, agent-permissions | 能力控制/岗位标准 | 岗位建议/任命记录 | M03/M04 依赖环；BOSS 任命 |
| M05 协同调度 | BLOCKED | orchestrator, scheduler, run-queue | 任务 DAG、能力档案 | 任务分配/交接 | 能力匹配未实现；依赖环 |
| M06 任务/项目 | CONDITIONAL | store, state-machine, project-log | 需求基线、权限策略 | Task/Run/历史 | M06/M13 环；Exam/Evidence 未统一 |
| M07 自动开发 | BLOCKED | providers, worker, workspace | 隔离环境、Provider 修复 | 代码/提交/测试 | 5 BLOCKED；无每任务 VM |
| M08 质量审查 | CONDITIONAL | evidence L1/L2, L3/L4/L5, test-runner | L3/L4 修复、发布阻断规则 | PASS/REJECTED/BLOCKED 证据 | L3/L4 DEFECT；专项缺失 |
| M09 实时预览 | BLOCKED | visual terminal（仅参考） | 预览技术方案/沙箱 | LIVE 成品/版本 | 无实现/无设计/无预算 |
| M10 上下文 | CONDITIONAL | context-manager, token-budget, project-log | Requirement 实体 | 续接/记忆 | 需求版本环；会话继承 |
| M11 履历/成本 | BLOCKED | budget/cost/usage, exam archive | 统一 ID/质量数据 | 履历/成功率/费用 | 数据模型/UI 不足 |
| M12 发布/回滚 | BLOCKED | release scripts, 2.0 历史证据 | GATE3 验收、Manifest | Release/回滚 | 发布环；无 Manifest/当前 HEAD 回滚 |
| M13 安全/日志 | CONDITIONAL | permissions, security, project-log, SSE | 鉴权矩阵、保留策略 | 权限/日志/审计 | API 矩阵 UNKNOWN；Task/权限环 |

状态定义：

- **CONDITIONAL**：现有基础较好，但 GATE1/BOSS 授权未完成，不能开工。
- **BLOCKED**：关键设计/依赖/证据缺口，不能开工。
- 没有 **READY** 模块；当前 0 正式准入。

## 三、最小可实施闭环（GATE2 之后）

```text
M01 需求/授权
→ M13 权限策略
→ M06 Task/Run
→ M08 Evidence/审查
→ M09 预览
→ M12 发布/回滚
→ M01 BOSS 验收
```

要求：

- 每一环有输入/输出契约；
- 每一环有唯一负责人；
- 每一环有测试/证据；
- 任一环未过，不得进入下一环；
- 允许 M10/M11/M03 并行支撑，不阻塞主链；
- 5 个考试 BLOCKED 只阻塞相应 Provider 的能力派遣，不阻塞无依赖模块。

## 四、可并行的条件候选

只有在 GATE1 冻结、BOSS 授权、技术方案批准后，以下模块可并行准备：

```text
M03 考试中心 UI（不改 Provider 执行）
M06 任务/Evidence 连接
M10 需求/上下文实体
M13 鉴权矩阵/日志
```

但：

- 不共享写入同一核心文件；
- 每项有独立 Task；
- 不先开发 M09/M12；
- 不能以“候选”冒充准入。

## 五、必须阻塞的模块

```text
M01：授权状态机未定义
M02：L3/L4 缺陷/总指挥边界
M04：能力控制/岗位环
M05：能力匹配/交接
M07：5 Provider BLOCKED/隔离
M09：无技术方案/无实现
M11：统一数据/UI
M12：发布环/Manifest/回滚
```

## 六、GATE2 当前结论

```text
正式准入：0
条件候选：5
阻塞：8
```

不具备开始 RW-001～RW-018 的条件；必须等 GATE1 冻结和 BOSS 授权。

## 七、禁止

- 不得以“现有代码存在”跳过技术方案；
- 不得以“单元测试全绿”跳过 GATE2；
- 不得同时修改同一核心模块；
- 不得先开发预览/发布再补需求；
- 不得自动任命 AI；
- 不得无预算/回滚方案开工。
