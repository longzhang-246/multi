# MULTI-ARCH-REVIEW-001 独立架构审核报告

- 审核日期：2026-11-29
- 仓库：`E:\codex\Multi-AI-Studio-recovery`
- 审核分支：`audit/arch-review-001-20261129`
- 被审基线：`c8edd7d`
- 上游审计：`2662b22`
- QUAL-002-R1 基线：`8342abe`
- 性质：独立架构审核；只审核，不开发，不冻结需求
- 未修改源码/正式配置/正式数据；未调用真实付费 Provider

## 一、审核结论

```text
77 项需求：不完整
至少遗漏：10 项需补立/确认
问题条目：20 个
需要合并：6 组
需要 BOSS 确认：13 项（3 项已有 PENDING + 10 项新补/拆分）
39 个功能单元映射：39/39，但存在强制映射，不能单独证明覆盖
冻结 REQ-BASELINE-1.0：不具备条件
```

最高优先级发现：

> **当前需求基线没有定义“一次完整真实项目交付”的验收要求；现有证据只有模块级任务（task-log、math）和平台 2.0 发布记录，没有从 BOSS 需求→授权→能力分配→多 AI 开发→实时预览→测试/审查→安装运行→BOSS 验收→回滚的完整真实项目证据。**

这不是单元测试/回归测试可以替代的。它是当前第一架构风险。

## 二、审核方法与证据

已核对：

```text
MULTI-1.0-UNIFIED-REQUIREMENTS-BASELINE.md
MULTI-1.0-REQUIREMENT-TRACEABILITY.md
MULTI-1.0-MISSING-REQUIREMENTS.md
MULTI-1.0-REQUIREMENTS-DEPENDENCIES.md
MULTI-1.0-REQUIREMENTS-AUDIT-REPORT.md
docs/evidence/MULTI-REQ-001-requirements.json
docs/evidence/MULTI-REQ-001-traceability-table.md
INDUSTRY-ARCH-COMPARISON.md
MULTI-MASTER-INVENTORY.md
QUAL-002-R1-REPORT.md
Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md
QUAL-002-EXAM-REPORT.md
docs/evidence/qual-002-exam-archive.json
docs/evidence/qual-002-r1-full-regression.log
MULTI_AI_STUDIO_2_0_PROGRESS.md
```

仓库事实：

```text
审核前工作区：clean
审核前分支：audit/industry-arch-master-inventory-20261129
审核前 HEAD：c8edd7d
历史审计：2662b22
QUAL-002-R1：8342abe
```

文档 SHA-256 已记录在：

```text
docs/evidence/MULTI-ARCH-REVIEW-001-evidence.json
```

## 三、第一轮 77 项需求的完整性

### 3.1 数量核对

```text
总数：77
用户明确：67
架构师建议：7
待确认：3
DONE：16
PARTIAL：42
NOT_STARTED：14
DEFECT：2
DUPLICATE：1
UNKNOWN：2
```

这些数字内部一致，39/39 功能单元也被至少一条需求引用。但数量一致不等于需求完整。

### 3.2 遗漏（至少 10 项）

1. `REQ-M01-007` 一次完整真实项目交付与 BOSS 验收（最高优先）。
2. `REQ-M01-008` L1/L2/L3 需求权限分层与冻结批准。
3. `REQ-M03-009` 考试中心完整 UI（总览/成员/雷达图/详情/复考）。
4. `REQ-M03-010` 团队级能力聚合与团队能力档案。
5. `REQ-M04-007` BOSS 正式岗位任命记录（推荐≠任命）。
6. `REQ-M05-007` 付费调用授权、禁止自动切 Provider、禁止无限重试。
7. `REQ-M08-010` 真实项目验收证据和安装成品验收（不是模块单测）。
8. `REQ-M12-007` 安装包独立运行/升级/回滚验收。
9. `REQ-M12-008` 历史版本/证据不可删除与保留策略。
10. `REQ-M13-006` 安装包/正式数据与 Git HEAD 的 provenance 核验。

其中第 1 项是 P0，直接对应用户“没有完整真实项目交付”的问题。

### 3.3 39/39 覆盖的真实性

覆盖数字是 39/39，但存在**强制映射**：

- `F34`（分支/worktree 痕迹）只映射到 `REQ-M13-005`；
- `F35`（Docs/Evidence）只映射到 `REQ-M13-005`；
- `F37`（5 个 BLOCKED）只映射到 `REQ-M03-003`；
- `F38`（真实审查缺陷）只映射到 `REQ-M08-003`；
- `F39`（回归 flake）只映射到 `REQ-M08-005`。

这说明“覆盖”只表示有引用，不表示有独立验收标准。不能把 39/39 当作完整度或真实交付证明。

## 四、13 个系统分类审核

高层面 M01-M13 可接受，但边界存在重叠：

- M01 BOSS 需求确认 vs M10 需求/上下文：需求版本、锁定、变更重复。
- M02 GPT 总指挥 vs M08 质量审查：GPT 最终验收和 L5 门禁边界未明确。
- M03 能力考试 vs M04 组织岗位：考试、岗位建议、BOSS 任命交叉。
- M05 协同调度 vs M06 任务管理：调度/唯一负责人/任务状态边界不清。
- M08 质量 vs M12 发布：L5 通过、发布批准、最终验收重复。
- M11 履历/成本覆盖不足：团队能力、返工率、实际交付质量没有独立需求。
- M13 安全/日志把 API 鉴权、安装版 provenance、正式数据混在一起，粒度过粗。

建议保留 13 个一级系统，但明确每个系统唯一事实源，不新增第 14 个开发模块。

## 五、39 个功能单元映射问题

1. 映射是为了达到 39/39 而扩展，缺少一对一层级验收。
2. F34/F35 属于“审计/文档/分支治理”，不应作为需求功能单元；应移入质量/发布治理，或明确标为 meta。
3. F37/F38/F39 是状态/缺陷，不是功能单元；把状态当 feature 会造成“覆盖”虚高。
4. F24 工程规则、F26 群聊、F12 lease 等被塞入宽泛需求，无法证明该功能有独立验收。
5. 部分需求包含多个 feature；矩阵没有“每条需求的验收是否覆盖 feature”的独立结论。

建议：保留 39 个审计单元，但增加 `coverageLevel`（DIRECT/PARTIAL/META/NOT_REQUIREMENT），不能再只报 39/39。

## 六、重复建设与职责冲突

| 组 | 重叠 | 结论 |
|---|---|---|
| 审查 | review.ts, review-schema, consensus, independent-review, L3-L5, gpt/codex reviewer | 多代接口，需统一入口；当前已存在 DEFECT |
| 审批 | approvals.ts, manual-plans.ts, engineering-rules.ts | 三类审批不同域，但 BOSS 授权单未统一 |
| 预算 | budget, budget-manager, budget-settings, token-budget, quota-bridge, workbuddy-quota | 多处价格/额度边界 |
| 日志 | project-log, project-session-log, log-consistency | 主日志/派生索引未明确 |
| 计划 | planner, ai-planner, ai-plan-repair, manual-plans | 人工计划应是审批事实源 |
| 发布 | scripts/build-windows-release, MULTI_AI_STUDIO_2_0 报告, 新 M12 需求 | 历史发布脚本/证据 vs 新发布中心，不能重复建 |

不建议删除，建议统一接口/事实源并保留历史兼容。

## 七、依赖审核：4 个循环依赖

实际矩阵存在：

1. `REQ-M01-006` ↔ `REQ-M12-003`
   - BOSS 最终验收依赖发布前批准；发布前批准又依赖 BOSS 最终验收。
2. `REQ-M03-008` ↔ `REQ-M04-002`
   - BOSS 允许/限制/禁止依赖岗位分配；岗位分配又依赖 BOSS 控制。
3. `REQ-M01-001` ↔ `REQ-M10-001`
   - 需求保存依赖需求版本；需求版本又依赖需求保存。
4. `REQ-M06-001` ↔ `REQ-M13-001`
   - Task ID/状态依赖权限；权限依赖 Task 上下文。

这些不是“相互关联”，而是**前置条件环**。冻结前必须拆成“数据基线→授权→执行→验收”单向链。

其他 14 个 NOT_STARTED 的依赖顺序也不完整：

- M09 预览全部依赖 M07-005，但 M07-005 也是 PARTIAL；
- M12-004/005 依赖 M12-003，而 M12-003 又进入环；
- M01-004 依赖 M01-003，但 M01-003 没有 BOSS 授权单实体；
- M08-008 依赖 M08-006，但 M08-006 是 PARTIAL/DEFECT。

## 八、L3/L4 缺陷和两个 UNKNOWN

现状：

```text
REQ-M08-003 L3 = DEFECT
REQ-M08-004 L4 = DEFECT
REQ-M12-006 = UNKNOWN
REQ-M13-002 = UNKNOWN
```

分类没有伪造 DONE，这是正确的；但冻结条件不足：

- L3/L4 DEFECT 没有明确“修复前禁止发布”的门禁表达式；
- 两个 UNKNOWN 没有 owner、判定标准、决策期限；
- M08-005 L5 依赖 L3/L4，但没有把 DEFECT 变成阻断发布的条件；
- 22/27 COMPLETED 与 5 BLOCKED 没有进入 M12 发布门禁。

建议：

- L3/L4 任一 DEFECT → M12 发布 BLOCKED；
- UNKNOWN 不得由架构建议自行判 DONE，必须 BOSS/GPT 决策；
- 5 BLOCKED 不计 0 分，必须有环境/协议 owner；
- 真实项目验收要求必须使用这些门禁。

## 九、真实项目交付能力：最高优先级 P0

### 9.1 已有证据是什么

- Q003：在临时仓库实现 `task-log`（2 个文件，11 个测试）→ GPT 最终验收；这是**模块任务**。
- QUAL-002：真实模型考试为 `add/sub` 数学模块 + 测试；这是**考试任务**。
- 2.0 RC4：历史报告记录安装运行、1.0.8 回滚、真实 DeepSeek/OpenAI 200、316/316；这是**平台发布**，不是 BOSS 项目交付。
- 当前仓库：410/410 测试、22/27 考试；这是**质量/考试状态**。

### 9.2 缺失证据

没有任何一条记录同时满足：

```text
BOSS 原始需求基线
→ 开发授权单
→ 能力档案/岗位匹配
→ 多 AI 并行/交接
→ 实时成品预览
→ 测试发现真实 BUG
→ 独立审查
→ 安装包实际运行
→ BOSS 最终验收
→ 失败回滚
```

因此必须把“完整真实项目交付”列为新的 P0 需求，而不是用 Q003/QUAL-002/2.0 报告替代。

### 9.3 与历史 2.0 证据的边界

`MULTI_AI_STUDIO_2_0_PROGRESS.md` 的 RC4 平台验收是历史平台版本证据：

- 不能证明当前 `8342abe` 安装版与 HEAD 一致；
- 不能证明有 BOSS 项目从需求到成品；
- 不能证明 5 个 BLOCKED 单元可承担项目；
- 不能替代 M09 预览和 M12 发布需求。

## 十、L1/L2/L3 权限分层

当前矩阵只有 `USER/ARCH/PENDING`：

```text
USER 67
ARCH 7
PENDING 3
```

没有正式的：

- **L1 BOSS 确认的核心需求**；
- **L2 经批准的技术实现方案**；
- **L3 AI 自主优化建议**。

`ARCH=7` 被标为架构建议，但没有 BOSS 批准记录；`PENDING=3` 只是待确认。不能把 67 条 USER 都当作已冻结 L1。需要为每条需求加：

```text
layer: L1|L2|L3
approval: BOSS_APPROVED|PENDING|NOT_REQUIRED
baselineVersion
```

未获 BOSS 批准，不得改 L1。

## 十一、20 个问题分级

详见：

```text
MULTI-ARCH-REVIEW-001-ISSUES.md
```

数量口径：

```text
问题条目：20
需要合并：6 组
需要 BOSS 确认：13（3 PENDING + 10 新补/拆分）
```

P0：

- ARI-001 完整真实项目交付缺失
- ARI-002 L1/L2/L3 分层缺失
- ARI-003 BOSS 验收/发布循环依赖
- ARI-004 BOSS 控制/岗位循环依赖
- ARI-012 Live Preview 缺失且无顶层交付验收
- ARI-015 L3/L4 DEFECT/UNKNOWN 未形成发布门禁
- ARI-016 14 项未开始依赖不完整
- ARI-017 BOSS 12 状态/最终验收需求缺失
- ARI-018 付费调用/自动切换/重试策略缺失

P1：

- ARI-005/006 基础循环依赖
- ARI-007 39/39 强制映射
- ARI-008 M12-004 状态与历史回滚证据冲突
- ARI-009/010/011 重叠/重复需求
- ARI-013 考试中心 UI 未显式
- ARI-014 团队能力缺失
- ARI-019 安装版/API 鉴权 UNKNOWN 无 owner
- ARI-020 模块重复未收口

## 十二、8 个必答问题

1. **77 项需求是否完整？** 不完整；至少遗漏 10 项。
2. **还遗漏多少项？** 10 项需补立/拆分。
3. **多少项需要修改？** 20 个问题条目（可能影响更多需求引用）。
4. **多少项需要合并？** 6 组重复/重叠。
5. **多少项需要 BOSS 确认？** 13 项（3 个已有 PENDING + 10 个新补/拆分）。
6. **P0/P1 风险？** 见第十一节和 ISSUES。
7. **是否具备冻结 REQ-BASELINE-1.0 条件？** 不具备。
8. **阻塞条件？** 见 `MULTI-ARCH-REVIEW-001-BASELINE-DECISION.md`。

## 十三、审核限制

- 只审核文档/源码/证据，不开发、不修复；
- 未调用真实付费 Provider；
- 未重新运行 410 测试；
- 2.0 安装版/正式数据未核验；
- 5 个 BLOCKED 未重考；
- 外部进程仅观察，不终止；
- 本报告不是 BOSS 批准，也不是 GPT 架构批准。

## 十四、Git 与证据

审核分支：`audit/arch-review-001-20261129`

审核证据：

```text
docs/evidence/MULTI-ARCH-REVIEW-001-evidence.json
```

交付：

```text
docs/MULTI-ARCH-REVIEW-001-REPORT.md
docs/MULTI-ARCH-REVIEW-001-ISSUES.md
docs/MULTI-ARCH-REVIEW-001-BASELINE-DECISION.md
```

最终提交见 Git log；提交后工作区 clean。
