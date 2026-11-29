# Multi-AI Studio 1.0 五阶段施工总基线

- 基线提交：`4119f61`
- 施工分支：`feature/multi-1.0-five-stage`
- 阶段：**阶段1 需求治理与施工基线**
- 状态： GATE1 已冻结，Phase 1 已签认。后续状态见统一总进度。
- 本阶段不进入阶段2，不修改生产源码/正式数据

## 一、总账

```text
需求原始记录：87（原 77 + 补充 10）
去重后唯一需求范围：78
施工工作包：15（WP-P1-01 ～ WP-P5-01）
唯一 ID：87 个 REQ ID + 78 个 CR 范围 ID + 15 个 WP ID
未映射需求：0
重复映射：0
阶段：5
```

需求状态：

```text
DONE：16
PARTIAL：45
NOT_STARTED：20
DEFECT：2
DUPLICATE：1
UNKNOWN：3
合计：87
```

**原始 71/87 未完全完成；去重后 62/78 未完成**（DONE 16）。`REQ-M08-009` 是“去重收口”工作项，不是另一条需求的重复行；不能把 87 与 78 相加。

### 2.1 DUPLICATE 核对

```text
REQ-M08-009 = 1 条“去重收口”工作项
不是重复 ID，也不是把某条需求重复计数
6 组语义重叠：87 行 → 78 个唯一 CR 范围
原始 87 条记录全部保留；施工进度以 78 个范围统计
```

## 二、五阶段工作包

| WP | 阶段 | 工作包 | 需求（唯一映射） | 未完成数 |
|---|---|---|---|---:|
| WP-P1-01 | 1 | 需求台账与 L1/L2/L3 治理 | M01-001,002,003,004,005,006,007,008 | 8 |
| WP-P1-02 | 1 | 项目记忆的需求引用边界 | M10-001,002 | 2 |
| WP-P1-03 | 1 | 重复模块/重复需求收口 | M08-009 | 1 |
| WP-P2-01 | 2 | 考试、档案与能力控制 | M03-001..M03-010 | 7 |
| WP-P2-02 | 2 | 组织岗位与 BOSS 任命 | M04-001..M04-007 | 6 |
| WP-P2-03 | 2 | Task/Run 与统一任务中心 | M06-001..M06-006 | 3 |
| WP-P2-04 | 2 | 权限、日志、安全与 provenance | M13-001..M13-006 | 3 |
| WP-P2-05 | 2 | 工作履历与成本 | M11-001..M11-004 | 3 |
| WP-P3-01 | 3 | 调度、协作、交接与恢复 | M05-001..M05-007 | 7 |
| WP-P3-02 | 3 | 真实开发执行与 Provider 修复 | M07-001..M07-006 | 5 |
| WP-P3-03 | 3 | 上下文续接与项目记忆 | M10-003..M10-005 | 2 |
| WP-P3-04 | 3 | GPT 总指挥与架构协作边界 | M02-001..M02-005 | 5 |
| WP-P4-01 | 4 | Evidence 与 L3/L4/L5 质量审查 | M08-001..M08-008,M08-010 | 6 |
| WP-P4-02 | 4 | 实时成品预览 | M09-001..M09-005 | 5 |
| WP-P5-01 | 5 | 版本、发布、安装与回滚 | M12-001..M12-008 | 8 |

> 表中 `Mxx-yyy..` 为连续编号简写；精确 ID 列表在
> `docs/evidence/MULTI-1.0-PHASE1-BACKLOG.json` 的 `packages[].reqIds`。

## 三、阶段统计

| 阶段 | 工作包 | 需求数 | 未完成需求 | 说明 |
|---|---:|---:|---:|---|
| 阶段1 需求治理 | 3 | 11 | 11 | 8 个去重范围；AWAITING_BOSS（FINAL_ACCEPTANCE_PENDING）（411/411） |
| 阶段2 基础管理 | 5 | 33 | 22 | 31 个去重范围；未开始 |
| 阶段3 AI 协同开发 | 4 | 21 | 19 | 21 个去重范围；未开始 |
| 阶段4 质量与成品 | 2 | 14 | 11 | 12 个去重范围；未开始 |
| 阶段5 真实验收/发布 | 1 | 8 | 8 | 6 个去重范围；未开始 |

阶段1 的 11 条需求中，包含 BOSS 授权/需求台账/上下文引用/重复收口；不是因为功能未开发；全量回归已 411/411，当前只剩 BOSS 确认阻塞阶段验收。

## 三点五、最新施工进度与阶段2状态

### BOSS 决策

```text
D1 CONFIRMED_BY_BOSS
D2 CONFIRMED_BY_BOSS（BOSS 保留最终任命权）
D5 CONFIRMED_BY_BOSS
D6 CONFIRMED_BY_BOSS
D3 DEFERRED（阶段4前）
D4 DEFERRED（阶段5实施前）
D7 DEFERRED（阶段5最终验收前）
13 个原 ID 全部保留
```

正式记录：

`docs/MULTI-1.0-BOSS-DECISION-RECORD-001.md`

### 最新总进度

```text
原始需求：87
去重范围：78
已完成（DONE）：16
未完全完成：62/78（原始 71/87）
工作包：15
阶段1任务：7 DONE / 0 BLOCKED
阶段1全量回归：两次 411/411
GATE1：FROZEN（BOSS FINAL V1.0 总指令）
```

### 阶段2进度

WP-P2-01 已开始，完成考试历史、能力雷达和同版考试成绩比较。其他工作包见统一总进度。

## 四、20 个既有问题的阶段归属

20 个问题全部有唯一主阶段，不删除原编号：

| 阶段 | 问题数 | 问题编号（主归属） |
|---|---:|---|
| 阶段1 需求治理 | 16 | ARI-001～ARI-014、ARI-017、ARI-018 |
| 阶段2 基础管理 | 2 | ARI-016、ARI-020 |
| 阶段3 AI 协同 | 0 | — |
| 阶段4 质量/成品 | 1 | ARI-015 |
| 阶段5 验收/发布 | 1 | ARI-019 |

跨阶段说明：

- ARI-001 的需求补立归阶段1，真实项目证据归阶段5；
- ARI-012 的验收要求归阶段1，预览实现归阶段4；
- ARI-015/019 的实现/验证归阶段4/5；
- 精确映射见 JSON `issueMapping`。

## 五、去重规则

保留 6 组唯一事实源：

1. `M01-001/M01-002/M10-001` → RequirementBaseline + ChangeRequest，M10 只读引用。
2. `M03-007/M11-003` → ExamArchive 单一成绩源，M11 只聚合。
3. `M08-003/M08-004/M08-006` → L3/L4 审查、L5 门禁、防伪职责分开。
4. `M12-003/M12-004/M12-005` → 发布前验收、回滚、Manifest 分开。
5. `M01-005/M12-003` → 开发方案审批 vs 发布验收分开。
6. `M04-001/M04-002` → 岗位标准、能力匹配、BOSS 任命分开。

去重不是删除需求；原需求编号全部保留并映射到 WP。

## 六、阶段门禁

```text
阶段1 验收（AWAITING_BOSS（FINAL_ACCEPTANCE_PENDING））
  ↓
阶段2 基础管理
  ↓
阶段3 AI 协同开发
  ↓
阶段4 质量审查与成品
  ↓
阶段5 真实项目验收与正式发布
```

硬规则：

- 阶段1 未 BOSS 确认，不进入阶段2；
- 阶段2 未通过，不进入阶段3；
- 每阶段独立 Git commit；
- 每阶段更新总进度/剩余台账；
- 每阶段必须有构建、测试、真实运行证据；
- 单元测试全绿不能替代真实项目交付。

## 七、最小闭环

```text
RequirementLedger → BOSS 授权 → 权限策略 → Task/Run
→ 单 AI 真实代码 → Evidence/测试 → L3-L5
→ 真实预览 → 发布前验收 → BOSS 发布批准
→ 发布/回滚 → BOSS 最终验收
```

先用一个项目、一个模块、一个 AI+审查者跑通全链；不要先铺开 27 个 Provider 或全部 13 系统。

## 八、校验

机器清单：

```text
docs/evidence/MULTI-1.0-PHASE1-BACKLOG.json
```

唯一性/映射/DAG 校验：

```text
scripts/validate-multi-1.0-phase1.js
docs/evidence/MULTI-1.0-PHASE1-VALIDATION.json
```

校验目标：

```text
87 条需求全部映射
0 条未映射
0 条重复映射
15 个 WP ID 唯一
5 个阶段存在
15 个 WP 依赖无环
13 位 BOSS 决策唯一
```

## 九、当前边界

- 本文件不是需求冻结、不是开发授权、不是 BOSS 批准；
- 阶段1 只完成施工基线、去重和校验；
- 阶段2 不开始；
- 不修改生产源码/正式数据；
- 不调用真实付费 Provider；
- 不自动任命 AI。

## 统一总进度

本节为五阶段施工进度入口。Phase 1 冻结候选、权限登记与补充验收标准见 [GATE1 冻结候选清单](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md)。BOSS 在 FINAL V1.0 总指令批准冻结 REQ-BASELINE-1.0-rc.1（候选提交 9842b31）并授权自动 GATE2 技术检查。Phase 1 共 7 项，完成 7 项，阻塞 0 项。现有两份回归日志各记录 411 通过、0 失败，构建和修复对应 ca3b1ca。冻结批准见阶段1 JSON 台账中的 gate1Freeze 记录。

Phase 2～5 分别有 5、4、2、1 个工作包。Phase 2 当前 1 项进行中、0 项完成。其余各包按依赖核查技术准入。历史实现状态继续由既有台账追踪。Codex 为主实施人，AI 岗位由 BOSS 决定。

| 工作包 | 当前状态 | 负责人 | 代码、测试、Evidence、Git | 阻塞及下一步 |
|---|---|---|---|---|
| WP-P1-01 需求台账与L1/L2/L3治理 | 已签认 | Codex / BOSS | 阶段1报告、冻结候选及 ca3b1ca 回归证据 | P1-T06 已关闭 |
| WP-P1-02 项目记忆的需求引用边界 | 已签认 | Codex / BOSS | 阶段1报告、冻结候选及 ca3b1ca 回归证据 | P1-T06 已关闭 |
| WP-P1-03 重复模块/重复需求收口 | 已签认 | Codex / BOSS | 阶段1报告、冻结候选及 ca3b1ca 回归证据 | P1-T06 已关闭 |
| WP-P2-01 考试、档案与能力控制 | 进行中 | Codex | 考试历史、雷达、同版趋势、API 与专项测试；[Electron 实测](evidence/MULTI-P2-01-EXAM-RADAR-SMOKE.json) | 只读历史展示复用现有 API 和归档，测试在临时环境运行；单项评分、独立归档、能力政策与 Qwen 需求理解复考已接入；[真实复考证据](evidence/MULTI-P2-01-QWEN-REQUIREMENTS-RETEST.json)。真实复考提交的全量回归为 415/415，成绩派单提交 387fa5b 为 416/416。后台任务执行、恢复及手动 Agent 生命周期校验已接入能力限制。直接调用路径与跨 Provider 考试仍待核验。团队未明确指派时，同优先级按相关能力成绩排序。其他题型、执行路径和统一 Task/Run 关联仍未关闭 |
| WP-P2-02 组织岗位与BOSS任命 | 未准入 | Codex | 待施工 | WP-P2-01；核对 GATE2 准入后执行 |
| WP-P2-03 Task/Run与统一任务中心 | 未准入 | Codex | 待施工 | WP-P2-04；核对 GATE2 准入后执行 |
| WP-P2-04 权限、日志、安全与provenance | 未准入 | Codex | 待施工 | WP-P1-01；核对 GATE2 准入后执行 |
| WP-P2-05 工作履历与成本 | 未准入 | Codex | 待施工 | WP-P2-01、WP-P2-03；核对 GATE2 准入后执行 |
| WP-P3-01 调度、协作、交接与恢复 | 未准入 | Codex | 待施工 | WP-P2-01、WP-P2-02、WP-P2-03；核对 GATE2 准入后执行 |
| WP-P3-02 真实开发执行与Provider修复 | 未准入 | Codex | 待施工 | WP-P2-03、WP-P2-04；核对 GATE2 准入后执行 |
| WP-P3-03 上下文续接与项目记忆 | 未准入 | Codex | 待施工 | WP-P2-03；核对 GATE2 准入后执行 |
| WP-P3-04 GPT总指挥与架构协作边界 | 未准入 | Codex | 待施工 | WP-P2-01、WP-P2-02、WP-P2-03；核对 GATE2 准入后执行 |
| WP-P4-01 Evidence与L3/L4/L5质量审查 | 未准入 | Codex | 待施工 | WP-P3-01、WP-P3-02；核对 GATE2 准入后执行 |
| WP-P4-02 实时成品预览 | 未准入 | Codex | 待施工 | WP-P4-01、WP-P3-02；核对 GATE2 准入后执行 |
| WP-P5-01 版本、发布、安装与回滚 | 未准入 | Codex | 待施工 | WP-P4-01、WP-P4-02、WP-P1-01；核对 GATE2 准入后执行 |

### 本次任务书与既有 Phase 3 编号对应

| 本次任务书 | 既有台账范围 |
|---|---|
| WP-P3-01 总指挥与统一组织 | 既有 WP-P3-04（M02），消费 Phase 2 岗位与任务数据 |
| WP-P3-02 能力匹配与分配 | 既有 WP-P3-01（M05）中的匹配与派单，依赖 Phase 2 能力档案 |
| WP-P3-03 协同、交接与冲突 | 既有 WP-P3-01（M05）的协作部分与 WP-P3-02（M07）的开发执行 |
| WP-P3-04 需求版本、记忆、续接与预算 | 既有 WP-P3-03（M10）、WP-P1-01 的需求基线及 WP-P2-05 的成本记录 |

### WP-P5-01 第十一章正式交付

前置为五阶段验收通过、最终源提交已核验，以及 D4、D7 和 BOSS 发布批准。D3 仍在 Phase 4 前确认。

1. 从最终验收源码构建 Windows 安装包，记录软件版本、构建编号、Git commit、最终标签、Release Manifest、SHA-256 和完整构建日志。
2. Codex 在独立环境验证安装前检查、安装、启动、核心冒烟、数据与配置目录、安装包完整性，以及获批的升级、备份和回滚范围。
3. 保存可继续开发的完整 Git 仓库及历史。独立归档包含前后端、Electron、配置模板、数据库结构和迁移、构建与自动化脚本、测试、文档及第三方依赖清单。检查 API Key、密码和个人令牌并在干净环境验证重建。
4. 交付安装包、独立源码压缩包、Git 仓库与最终提交/标签、版本说明、安装说明、数据备份恢复说明、构建测试报告、Manifest 与 SHA-256、最终验收报告。
5. 所有交付物生成并校验后停止自动施工。BOSS 本人执行正式安装并确认。保留当前正式版本、配置、数据及旧版本。

### 连续施工授权补充

BOSS 以 67be9d3 为授权起点，允许 Phase 2～5 连续施工及已接入 Provider 的正常付费调用。D3、D4、D7 在对应阶段记录默认技术方案和验证证据。正式发布、正式安装和不可逆操作仍由 BOSS 决定。

服务商优势页已接入模型能力设置。现有成员选择入口执行能力约束：禁止时跳过该成员，限制时需要明确指定，允许遵循现有成员资格。该入口只检查与执行岗位关联的能力。其他执行路径、考试成绩参与匹配及真实单项考试仍待完整验证。

### Phase 2 执行入口复验

- 代码提交 `9ec6dcb`。后台任务在创建工作区和预留预算前重查能力规则，常规执行与恢复沿用同一检查。手动 Agent 生命周期校验也执行该规则。
- `npm test` 完整通过 416/416（1 + 1 + 13 + 401），编译通过。测试进程移除了会污染隔离用例的本机 Qwen 环境变量。
- QUAL-002 原始 27 单元仍为 22 COMPLETED、5 BLOCKED、0 FAILED。阻塞有历史证据：Qwen Turbo HTTP 429，Codex CLI 不支持该模型标识，WorkBuddy Auto 返回无效 JSON，WorkBuddy GLM-5.1 HTTP 502，Kimi K3 返回无效 JSON。见 [R1](evidence/qual-002-r1-retries.json) 和 [R1B](evidence/qual-002-r1b-retries.json)。这是历史结果，本轮未重考这五个单元。
- 本次新增正式关闭需求 0。直接模型调用、全部题型与 Provider、统一 Task/Run/Evidence 关联仍未闭环。Phase 2 进行中，Phase 3～5 未验收。

### 逐项需求盘点（a9f7aab）

核对冻结台账、原始需求、补充条款和目标分支的 501 条可达 Git 提交。逐条列出冻结台账标记、已有证据与工作包依赖。DONE 为已有证据的历史验收标记；本轮尚无新的整项验收，未将专项测试或新提交计为需求关闭。

原始 87 条统计 PARTIAL 45、NOT_STARTED 20、DUPLICATE 1、DONE 16、UNKNOWN 3、DEFECT 2。78 个唯一范围为 PARTIAL 39、NOT_STARTED 18、DUPLICATE 1、DONE 16、UNKNOWN 3、DEFECT 1。工作包前置关系显示施工依赖，只有已确认无法继续的工作才计 BLOCKED。UNKNOWN、PARTIAL、DEFECT、NOT_STARTED、DUPLICATE 均不计 DONE。阶段准入由总进度确认。

9ec6dcb 在后台任务运行前重查能力规则，手动校验亦受约束，并增加阻止原因事件。a9f7aab 是两者之间唯一的新提交，只更新总账 7 行，记录 416/416 完整回归及五项历史考试阻塞。

| 原始需求 | 唯一范围 | 历史状态 | 工作包及前置 | 已登记证据 |
|---|---|---|---|---|
| REQ-M01-001 保存完整原始需求且不能被成员聊天覆盖 | CR-001 | PARTIAL | WP-P1-01 | [MULTI-1.0-UNIFIED-REQUIREMENTS-BASELINE.md](MULTI-1.0-UNIFIED-REQUIREMENTS-BASELINE.md) |
| REQ-M01-002 需求版本与变更建议记录 | CR-001 | PARTIAL | WP-P1-01 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M01-003 讨论与正式开发授权分离 | CR-002 | PARTIAL | WP-P1-01 | [Q003-R3-L3-L4-L5-REPORT.md](Q003-R3-L3-L4-L5-REPORT.md) |
| REQ-M01-004 BOSS 开发审批单与 12 状态 | CR-003 | NOT_STARTED | WP-P1-01 | 待逐项核验 |
| REQ-M01-005 开发方案含拆分/分工/预算/验收/回滚 | CR-004 | PARTIAL | WP-P1-01 | [QUAL-002-EXAM-REPORT.md](QUAL-002-EXAM-REPORT.md) |
| REQ-M01-006 BOSS 对最终成果与发布确认 | CR-005 | NOT_STARTED | WP-P1-01 | 待逐项核验 |
| REQ-M01-007 完整真实项目交付与BOSS验收 | CR-006 | NOT_STARTED | WP-P1-01 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M01-008 L1/L2/L3需求基线治理 | CR-007 | NOT_STARTED | WP-P1-01 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M10-001 需求锁定、版本与变更审批 | CR-001 | PARTIAL | WP-P1-02 ← WP-P1-01 | 待逐项核验 |
| REQ-M10-002 成员聊天不改变需求，UNKNOWN 标记 | CR-008 | PARTIAL | WP-P1-02 ← WP-P1-01 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M08-009 审查/审批/预算/日志模块去重收口 | CR-009 | DUPLICATE | WP-P1-03 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M03-001 自动读取全部已接入 AI 执行单元 | CR-010 | DONE | WP-P2-01 ← WP-P1-01 | [qual-001-ai-inventory.json](evidence/qual-001-ai-inventory.json) |
| REQ-M03-002 区分 Provider/模型版本/执行方式 | CR-011 | DONE | WP-P2-01 ← WP-P1-01 | [qual-001-ai-inventory.json](evidence/qual-001-ai-inventory.json) |
| REQ-M03-003 十项基础考试与真实评分 | CR-012 | PARTIAL | WP-P2-01 ← WP-P1-01 | [qual-002-exam-archive.json](evidence/qual-002-exam-archive.json) |
| REQ-M03-004 代码/测试/审查岗位实际工程证据 | CR-013 | PARTIAL | WP-P2-01 ← WP-P1-01 | [qual-002-exams.json](evidence/qual-002-exams.json) |
| REQ-M03-005 隐藏题和专项能力测试 | CR-014 | PARTIAL | WP-P2-01 ← WP-P1-01 | [qual-002-r1-retries.json](evidence/qual-002-r1-retries.json) |
| REQ-M03-006 永久成绩档案，追加不覆盖 | CR-015 | DONE | WP-P2-01 ← WP-P1-01 | [qual-002-exam-archive.json](evidence/qual-002-exam-archive.json) |
| REQ-M03-007 单项复考与能力趋势 | CR-016 | PARTIAL | WP-P2-01 ← WP-P1-01 | [qual-002-exam-center-smoke.json](evidence/qual-002-exam-center-smoke.json) |
| REQ-M03-008 BOSS 设置允许/限制/禁止并按档案派单 | CR-017 | NOT_STARTED | WP-P2-01 ← WP-P1-01 | 待逐项核验 |
| REQ-M03-009 考试中心完整UI | CR-018 | PARTIAL | WP-P2-01 ← WP-P1-01 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M03-010 团队能力聚合 | CR-019 | NOT_STARTED | WP-P2-01 ← WP-P1-01 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M04-001 固定岗位职责/准入/权限/退出 | CR-020 | PARTIAL | WP-P2-02 ← WP-P2-01 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M04-002 按真实考试结果分配岗位 | CR-020 | NOT_STARTED | WP-P2-02 ← WP-P2-01 | 待逐项核验 |
| REQ-M04-003 唯一负责人与工作边界 | CR-021 | PARTIAL | WP-P2-02 ← WP-P2-01 | [QUAL-002-EXAM-REPORT.md](QUAL-002-EXAM-REPORT.md) |
| REQ-M04-004 成员替换不改变统一机制 | CR-022 | PARTIAL | WP-P2-02 ← WP-P2-01 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M04-005 成员不得自行扩大权限 | CR-023 | DONE | WP-P2-02 ← WP-P2-01 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M04-006 能力档案关联 Agent ID，不建第二注册表 | CR-024 | PARTIAL | WP-P2-02 ← WP-P2-01 | [QUAL-001-EXAM-ARCHITECTURE.md](QUAL-001-EXAM-ARCHITECTURE.md) |
| REQ-M04-007 BOSS正式岗位任命记录 | CR-025 | NOT_STARTED | WP-P2-02 ← WP-P2-01 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M06-001 项目/任务 ID 和状态 | CR-026 | DONE | WP-P2-03 ← WP-P2-04 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M06-002 任务历史/查询/执行记录 | CR-027 | DONE | WP-P2-03 ← WP-P2-04 | [Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md](Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md) |
| REQ-M06-003 原子状态机与重启恢复 | CR-028 | DONE | WP-P2-03 ← WP-P2-04 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M06-004 计划版本与人工审批 | CR-029 | PARTIAL | WP-P2-03 ← WP-P2-04 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M06-005 项目/任务 UI 与 API | CR-030 | PARTIAL | WP-P2-03 ← WP-P2-04 | [qual-002-exam-center-smoke.json](evidence/qual-002-exam-center-smoke.json) |
| REQ-M06-006 Task/Run/Evidence/Exam 统一追溯 | CR-031 | PARTIAL | WP-P2-03 ← WP-P2-04 | [qual-002-exams.json](evidence/qual-002-exams.json) |
| REQ-M13-001 权限硬边界/路径/命令/网络 | CR-032 | DONE | WP-P2-04 ← WP-P1-01 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M13-002 API 鉴权矩阵/越权测试 | CR-033 | UNKNOWN | WP-P2-04 ← WP-P1-01 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M13-003 API Key/秘密不泄露 | CR-034 | DONE | WP-P2-04 ← WP-P1-01 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M13-004 审计日志/SSE/恢复 | CR-035 | DONE | WP-P2-04 ← WP-P1-01 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M13-005 不修改正式数据、健康检查、故障恢复 | CR-036 | PARTIAL | WP-P2-04 ← WP-P1-01 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M13-006 安装版/正式数据provenance | CR-037 | UNKNOWN | WP-P2-04 ← WP-P1-01 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M11-001 记录 AI 工作成果/成功率/返工率 | CR-038 | PARTIAL | WP-P2-05 ← WP-P2-01、WP-P2-03 | [qual-002-exam-archive.json](evidence/qual-002-exam-archive.json) |
| REQ-M11-002 记录任务 Token 和费用 | CR-039 | DONE | WP-P2-05 ← WP-P2-01、WP-P2-03 | [Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md](Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md) |
| REQ-M11-003 能力历史对比和趋势 | CR-016 | PARTIAL | WP-P2-05 ← WP-P2-01、WP-P2-03 | [qual-002-exam-center-smoke.json](evidence/qual-002-exam-center-smoke.json) |
| REQ-M11-004 费用历史/未知价格不伪造 | CR-040 | PARTIAL | WP-P2-05 ← WP-P2-01、WP-P2-03 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M05-001 自动理解、拆解并建依赖 | CR-041 | PARTIAL | WP-P3-01 ← WP-P2-01、WP-P2-02、WP-P2-03 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M05-002 能力匹配与自动分配 | CR-042 | NOT_STARTED | WP-P3-01 ← WP-P2-01、WP-P2-02、WP-P2-03 | 待逐项核验 |
| REQ-M05-003 并行开发 | CR-043 | PARTIAL | WP-P3-01 ← WP-P2-01、WP-P2-02、WP-P2-03 | [QUAL-002-EXAM-REPORT.md](QUAL-002-EXAM-REPORT.md) |
| REQ-M05-004 文件冲突与共享工作区治理 | CR-044 | PARTIAL | WP-P3-01 ← WP-P2-01、WP-P2-02、WP-P2-03 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M05-005 交接、失败重试、暂停恢复 | CR-045 | PARTIAL | WP-P3-01 ← WP-P2-01、WP-P2-02、WP-P2-03 | [Q003-R3-L3-L4-L5-REPORT.md](Q003-R3-L3-L4-L5-REPORT.md) |
| REQ-M05-006 独立测试/审查/退回/最终交付 | CR-046 | PARTIAL | WP-P3-01 ← WP-P2-01、WP-P2-02、WP-P2-03 | [Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md](Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md) |
| REQ-M05-007 付费调用/Provider切换/重试策略 | CR-047 | NOT_STARTED | WP-P3-01 ← WP-P2-01、WP-P2-02、WP-P2-03 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M07-001 在隔离仓库真实改代码 | CR-048 | PARTIAL | WP-P3-02 ← WP-P2-03、WP-P2-04 | [qual-002-exams.json](evidence/qual-002-exams.json) |
| REQ-M07-002 构建、运行、终端与失败处理 | CR-049 | PARTIAL | WP-P3-02 ← WP-P2-03、WP-P2-04 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M07-003 覆盖所有 Provider/模型执行单元 | CR-050 | PARTIAL | WP-P3-02 ← WP-P2-03、WP-P2-04 | [qual-002-exam-archive.json](evidence/qual-002-exam-archive.json) |
| REQ-M07-004 Codex/WorkBuddy/外部 CLI 连接 | CR-051 | PARTIAL | WP-P3-02 ← WP-P2-03、WP-P2-04 | [qual-002-r1b-retries.json](evidence/qual-002-r1b-retries.json) |
| REQ-M07-005 每任务隔离工作区/成品环境 | CR-052 | PARTIAL | WP-P3-02 ← WP-P2-03、WP-P2-04 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M07-006 工具与文件权限硬边界 | CR-053 | DONE | WP-P3-02 ← WP-P2-03、WP-P2-04 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M10-003 65/70/75 上下文阈值 | CR-054 | DONE | WP-P3-03 ← WP-P2-03 | [QUAL-002-EXAM-REPORT.md](QUAL-002-EXAM-REPORT.md) |
| REQ-M10-004 新会话继承任务上下文和历史决策 | CR-055 | PARTIAL | WP-P3-03 ← WP-P2-03 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M10-005 项目记忆/技术决策/BUG/修复记录 | CR-056 | PARTIAL | WP-P3-03 ← WP-P2-03 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M02-001 GPT 理解和结构化拆分需求 | CR-057 | PARTIAL | WP-P3-04 ← WP-P2-01、WP-P2-02、WP-P2-03 | [Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md](Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md) |
| REQ-M02-002 任务分配与唯一负责人 | CR-058 | PARTIAL | WP-P3-04 ← WP-P2-01、WP-P2-02、WP-P2-03 | [QUAL-002-R1-REPORT.md](QUAL-002-R1-REPORT.md) |
| REQ-M02-003 架构冲突/重复建设识别 | CR-059 | PARTIAL | WP-P3-04 ← WP-P2-01、WP-P2-02、WP-P2-03 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M02-004 GPT 不得自动拥有总指挥权限 | CR-060 | PARTIAL | WP-P3-04 ← WP-P2-01、WP-P2-02、WP-P2-03 | [INDUSTRY-ARCH-COMPARISON.md](INDUSTRY-ARCH-COMPARISON.md) |
| REQ-M02-005 GPT 独立审查不得覆盖质量门禁失败 | CR-061 | PARTIAL | WP-P3-04 ← WP-P2-01、WP-P2-02、WP-P2-03 | [Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md](Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md) |
| REQ-M08-001 Evidence Collector | CR-062 | DONE | WP-P4-01 ← WP-P3-01、WP-P3-02 | [Q003-R3-L3-L4-L5-REPORT.md](Q003-R3-L3-L4-L5-REPORT.md) |
| REQ-M08-002 Evidence Resolver + Manifest | CR-063 | DONE | WP-P4-01 ← WP-P3-01、WP-P3-02 | [Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md](Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md) |
| REQ-M08-003 L3 独立审查 | CR-064 | DEFECT | WP-P4-01 ← WP-P3-01、WP-P3-02 | [Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md](Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md) |
| REQ-M08-004 L4 双 AI 交叉复核 | CR-064 | DEFECT | WP-P4-01 ← WP-P3-01、WP-P3-02 | [Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md](Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md) |
| REQ-M08-005 L5 程序化门禁 | CR-065 | PARTIAL | WP-P4-01 ← WP-P3-01、WP-P3-02 | [Q003-R3-L3-L4-L5-REPORT.md](Q003-R3-L3-L4-L5-REPORT.md) |
| REQ-M08-006 防虚假测试/伪造证据/错误批准 | CR-064 | PARTIAL | WP-P4-01 ← WP-P3-01、WP-P3-02 | [Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md](Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md) |
| REQ-M08-007 审查与 Git HEAD 绑定 | CR-066 | DONE | WP-P4-01 ← WP-P3-01、WP-P3-02 | [Q003-R3-L3-L4-L5-REPORT.md](Q003-R3-L3-L4-L5-REPORT.md) |
| REQ-M08-008 空测试/假通过/正确误拒/长任务/交接/隐藏 BUG 专项 | CR-067 | NOT_STARTED | WP-P4-01 ← WP-P3-01、WP-P3-02 | 待逐项核验 |
| REQ-M08-010 真实项目验收证据 | CR-068 | NOT_STARTED | WP-P4-01 ← WP-P3-01、WP-P3-02 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M09-001 Web 成品实时预览 | CR-069 | NOT_STARTED | WP-P4-02 ← WP-P4-01、WP-P3-02 | 待逐项核验 |
| REQ-M09-002 Electron 成品实时预览 | CR-070 | NOT_STARTED | WP-P4-02 ← WP-P4-01、WP-P3-02 | 待逐项核验 |
| REQ-M09-003 图片/PPT/Excel 预览 | CR-071 | NOT_STARTED | WP-P4-02 ← WP-P4-01、WP-P3-02 | 待逐项核验 |
| REQ-M09-004 成员/任务/版本切换、实时刷新、回退 | CR-072 | NOT_STARTED | WP-P4-02 ← WP-P4-01、WP-P3-02 | 待逐项核验 |
| REQ-M09-005 真实状态机与隔离安全 | CR-073 | NOT_STARTED | WP-P4-02 ← WP-P4-01、WP-P3-02 | 待逐项核验 |
| REQ-M12-001 开发版与正式版隔离 | CR-074 | PARTIAL | WP-P5-01 ← WP-P4-01、WP-P4-02、WP-P1-01 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M12-002 版本号、构建指纹、发布证据 | CR-075 | PARTIAL | WP-P5-01 ← WP-P4-01、WP-P4-02、WP-P1-01 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M12-003 发布前验收与 BOSS 批准 | CR-004 | NOT_STARTED | WP-P5-01 ← WP-P4-01、WP-P4-02、WP-P1-01 | 待逐项核验 |
| REQ-M12-004 备份、失败回滚、保留历史版本 | CR-004 | NOT_STARTED | WP-P5-01 ← WP-P4-01、WP-P4-02、WP-P1-01 | 待逐项核验 |
| REQ-M12-005 Release Manifest 与签名链 | CR-004 | NOT_STARTED | WP-P5-01 ← WP-P4-01、WP-P4-02、WP-P1-01 | 待逐项核验 |
| REQ-M12-006 发布包与 Git HEAD/安装版对应 | CR-076 | UNKNOWN | WP-P5-01 ← WP-P4-01、WP-P4-02、WP-P1-01 | [MULTI-MASTER-INVENTORY.md](MULTI-MASTER-INVENTORY.md) |
| REQ-M12-007 安装包独立运行/升级/回滚 | CR-077 | PARTIAL | WP-P5-01 ← WP-P4-01、WP-P4-02、WP-P1-01 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |
| REQ-M12-008 历史版本/证据保留 | CR-078 | PARTIAL | WP-P5-01 ← WP-P4-01、WP-P4-02、WP-P1-01 | [MULTI-1.0-GATE1-FREEZE-CANDIDATE.md](MULTI-1.0-GATE1-FREEZE-CANDIDATE.md) |

本轮运行：管理员复考已将实际 Task、Run、归档证据与 Usage 关联。Qwen Max 完成，DeepSeek Flash 在请求前被价格门禁拦截，未发送付费请求。代码保持 Phase 2 进行中。跨 Provider 真调用、全部执行入口、全题型和完整权限审计仍待验收。见 [隔离执行证据](evidence/MULTI-P2-01-CROSS-PROVIDER-RETEST.json)。

完整回归首轮 414/416，R9 和 R11 在并行运行时出现 Worker 先退出。两文件纳入原有串行隔离组后，保持断言和测试数量，完整回归 416/416（1+1+13+3+3+395）。管理员鉴权和禁止能力的负向验证记录在同一隔离执行证据。此次新增正式关闭需求 0。

### Phase 2 价格注册表与 Flash 复考

统一价格查询继续由 CostPolicy 提供，官方 Flash 默认条目覆盖无本地配置的运行环境。按模型及端点解析，保存的端点价格可覆盖默认条目。价格更新生成版本 ID，并沿用已有追加式价格历史。复考入口要求价格可解析，余额与预算继续由现有门禁检查。Flash 的定价取自 [DeepSeek 官方价目](https://api-docs.deepseek.com/quick_start/pricing/)。工作日峰段判断沿用现有 UTC 时间规则，中国节假日例外尚未接入。

已对资格库存 7 个 Provider、27 个执行单元检查价格，3 个 API 单元有价、10 个 API 单元缺价、14 个为非 API 执行单元。后者按自身计量方式核验。活动设置中的模型也可通过费用策略接口查看。见 [逐模型价格覆盖](evidence/MULTI-MODEL-PRICE-COVERAGE.json)。

原 Flash 复考的 BLOCKED 证据与历史成绩保留。新一轮 Task、Run、归档与用量均已核验。DeepSeek 实际返回 105 输入、41 输出、0 缓存命中 Token，使用官方费率计算 USD 0.00004035，考核 100 分。见 [真实复考](evidence/MULTI-P2-01-DEEPSEEK-FLASH-PRICE-RETEST.json)。这项价格阻断已解除，Phase 2 全量验收仍待其他执行入口、复考和权限证据闭环。

第二轮全量回归 417/417 通过。首轮 416/417，失败项的本地测试端点原先使用不限定端点的价格。为测试端点显式配置价格后原断言全部通过。另一隔离请求验证未配置价格的转发端点返回 BLOCKED，上游请求 0、用量 0。只读核对当前安装配置同为 7 个 Provider、27 个执行单元；价格覆盖按本仓库候选版本计算。

### 持久施工与跨会话续接

BOSS 引用 554fd8d。实际开工提交 be8eded 包含该提交及其后的 DeepSeek Flash 价格修复。冻结需求沿用 REQ-BASELINE-1.0-rc.1。

- Codex 长期目标负责跨会话续接。本仓库的施工队列负责保存任务状态。入口为 `node scripts/multi-construction-queue.js status`，队列位于 Git 工作区元数据目录，独立于正式数据。
- 78 个唯一范围中有 16 个历史 DONE、62 个待闭环范围。`claim` 恢复活跃项或领取下一项，`checkpoint ID 说明` 保存现场，`block ID 原因` 记录阻塞并领取下一可执行项。
- 需求验收后用 `close ID COMMIT docs/evidence/文件` 关单并领取下一项。需有当前分支可达的提交、提交中存在的证据和实际验收结论。阶段验收用 `accept-phase 阶段 COMMIT docs/evidence/文件`，满足前置且该阶段范围都关闭后开放下一阶段。
- 续接时先确认分支、当前 HEAD、任务基线和检查点。原始需求及执行权限以总账、冻结材料和 BOSS 的连续施工授权为准。单个 Provider 或测试阻塞记入队列，正式发布和正式安装保持 BOSS 控制。

已核销 CR-012 / REQ-M03-003，冻结验收口径为 27 个单元均有状态、22 完成、5 BLOCKED。逐一对照实际调用原始记录、10 项得分及测试证据，保留 5 项阻塞。该验收基于历史真实执行记录。见 [M03-003 逐项验收证据](evidence/MULTI-REQ-M03-003-ACCEPTANCE.json)。

REQ-M03-004 工程取证检查发现 22 条历史成功记录均未在当前恢复仓库保留对应 Git 对象。历史评分保留，不能用重新制作的提交冒充原始产物。资格考试脚本已在清理临时仓库前保存源码 Git bundle、完整签名证据包及 SHA-256。在独立样例中确认可按原 HEAD 恢复，签名与校验一致，恢复后的测试可复跑。此结果只证明归档机制，缺少新一轮真实岗位考试及独立审查的交付证据。见 [工程证据保留验证](evidence/MULTI-REQ-M03-004-ARTIFACT-RETENTION.json)。

## 十、DeepSeek 接管后的最终施工进度（2026-11-29）

### 已交付

```text
Phase 4 Live Preview：已实现（HTML/资源/预览会话/iframe）
Phase 4 BOSS 考试控制：已实现（决策/访问/团队能力/持久化）
Phase 4 发布中心：已实现（Manifest 读取）
Phase 3 真实多 AI：DeepSeek + OpenAI 成功，真实修复 1 个缺陷
Phase 5 MSI：已构建并管理解包
Phase 5 打包版 Electron：真实启动/鉴权/API/页面冒烟通过
最终回归：423/423（isolated + parallel）
```

### 仍待关闭

```text
5 个考试单元 BLOCKED（历史外部原因，未重考）
Phase 2 全部组织/岗位/API 鉴权条目未逐条签认
升级/回滚未对正式安装版执行（保护正式安装，仅管理解包验证）
安装包未签名
D3/D4/D7 延后项
```

### 交付候选

```text
MSI：Multi-AI-Studio-2.0.1-win-x64.msi
SHA-256：31c78499245f8503f6c7dc7359c1053ad012471c15e6b44006d5814dbf3c3c52
源码：Multi-AI-Studio-1.0-source.zip
源码 SHA-256：1e839134a677ae610c49e9e42de20461f9e652b044b7b551926837beb2b01103
Release Manifest：release/latest.json（CANDIDATE）
```

状态：**Release Candidate；等待 BOSS 安装验收，不自行宣布正式发布。**
