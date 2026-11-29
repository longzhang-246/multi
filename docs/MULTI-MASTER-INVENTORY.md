# Multi-AI Studio 全系统现状盘点与最终建设总台账

- 审计日期：2026-11-29
- 仓库：`E:\codex\Multi-AI-Studio-recovery`
- 审计分支：`audit/industry-arch-master-inventory-20261129`
- 审计基线 HEAD：`8342abe`（`feature/q003-r3-review-evidence`）
- 审计前工作区：clean
- 审计方式：只读检查源码、Git、测试日志、Electron 页面、API、配置、报告与证据
- 本轮未修改源码、配置、正式数据；未安装、未发布、未调用真实付费 Provider

## 一、统计口径

### 1.1 代码规模

| 指标 | 数量 | 口径 |
|---|---:|---|
| TypeScript 源文件 | 107 | `src/**/*.ts`，不含 `dist`/`node_modules` |
| TypeScript 源行数 | 24,370 | 上述文件物理行数 |
| 测试文件 | 120 | `tests/**/*.test.ts` |
| Dashboard HTML | 4 | `dashboard/*.html` |
| 脚本 | 86 | `scripts/*.js` |
| Markdown 文档 | 319 | `docs/**/*.md` |
| Evidence JSON | 320 | `docs/evidence/**/*.json` |
| Evidence 日志 | 85 | `docs/evidence/**/*.log` |
| API 路由匹配点 | 75 | `server.ts` 中 `/api/` 路径判断（近似值，同一路由多方法会重复计数） |

### 1.2 考试状态

最新档案来自 `docs/evidence/qual-002-exam-archive.json`：

```text
考试执行单元：27
最新 COMPLETED：22
最新 BLOCKED：5
最新 FAILED：0
历史考试记录：44
```

原始 27 份记录、R1 重考和 R1b 重考全部保留；旧记录不覆盖。

### 1.3 测试状态

`docs/evidence/qual-002-r1-full-regression.log` 记录：

```text
410/410 通过
```

审计未重新运行测试（只读审计，避免写入 `dist` 和 evidence）；这是对已提交测试证据的核对，不是本次审计的独立重跑。

### 1.4 功能点统计

本文按 **39 个功能单元**统计，每个功能单元一个主状态，避免同一文件被多次计数。

```text
已完成且有证据：13
部分完成：15
未完成：4
待核实：1
存在缺陷：4
重复或废弃：2
合计：39
```

状态定义：

- **已完成且有证据**：有实现、自动化测试/真实调用/UI 证据，未发现阻断性缺口。
- **部分完成**：核心实现存在，但流程、边界、真实场景或连接不完整。
- **未完成**：没有可交付实现，或只有设计/占位。
- **待核实**：当前环境无法确认，不能按报告宣称通过。
- **存在缺陷**：有可复现失败、矛盾或错误行为。
- **重复或废弃**：模块重叠、旧路径或历史分叉，需去重/收口，不应直接删除。

## 二、39 个功能单元台账

| ID | 功能单元 | 主要文件/入口 | 状态 | 关键证据/说明 |
|---|---|---|---|---|
| F01 | Server/CLI/管理入口 | `src/server.ts`, `src/cli.ts`, `src/management.ts` | 部分完成 | 75 个 API 匹配点；真实 Electron/HTTP 证据存在；API 权限/边界仍分散 |
| F02 | Provider/模型注册表 | `model-registry.ts`, `model-config.ts`, `settings-center.ts` | 已完成且有证据 | Provider/模型/能力/价格注册；测试覆盖注册与路由 |
| F03 | Provider 适配器 | `providers/openai.ts`, `deepseek.ts`, `qwen-provider.ts`, `codex.ts`, `claude.ts` | 部分完成 | 22/27 考试完成；5 BLOCKED：qwen-turbo、codex-cli、WorkBuddy auto/glm-5.1、Kimi |
| F04 | AgentProfile/Team/Settings | `settings-center.ts`, `types.ts` | 部分完成 | 7 Provider、27 执行单元、55 Agent；能力档案未写入 SettingsCenter |
| F05 | 权限/安全/源保护 | `agent-permissions.ts`, `security.ts`, `source-protection.ts`, `workspace-guard.ts` | 已完成且有证据 | 角色 caps、路径/命令拒绝、审计测试；真实边界仍需演练 |
| F06 | Runtime/健康/Handoff | `agent-runtime.ts`, `agent-health.ts`, `agent-handoff-coordinator.ts` | 部分完成 | 有 handoff/health/lease；交接契约和中断恢复未统一 |
| F07 | Task/Run/Store/状态机 | `store.ts`, `state-machine.ts`, `types.ts` | 已完成且有证据 | 任务状态转换、原子 Store、重启恢复测试 |
| F08 | Scheduler/RunQueue | `scheduler.ts`, `run-queue.ts` | 部分完成 | 调度/队列/并发控制存在；claim/heartbeat/reclaim 语义不完整 |
| F09 | Orchestrator/TaskExecutor | `orchestrator.ts`, `orchestration-service.ts`, `task-executor.ts` | 部分完成 | 真实编排链和 E2E 测试；与考试/审批/预览尚未统一 |
| F10 | Worker/Supervisor/IPC | `worker/worker-main.ts`, `worker/*`, `supervisor-main.ts` | 部分完成 | 真实进程、权限审计、IPC 测试；跨平台恢复/隔离仍有边界 |
| F11 | Workspace/Worktree/隔离 | `workspace.ts`, `workspace-guard.ts` | 部分完成 | Git worktree 与路径隔离测试；无每任务 VM/容器/实时成品工作区 |
| F12 | Lease/Fencing | `orchestration-lease.ts`, `store.ts` | 已完成且有证据 | 进程租约、writer fencing、关闭顺序测试 |
| F13 | Context/Memory | `context-manager.ts`, `context-config.ts`, `token-budget.ts` | 部分完成 | 上下文阈值/续接/Token 预算；无通用 checkpoint/time-travel |
| F14 | Budget/Cost/Quota | `budget*.ts`, `cost-*.ts`, `quota-bridge.ts`, `workbuddy-quota.ts` | 部分完成 | 预算/价格/Usage/未知成本；模块重叠，真实成本不完整 |
| F15 | Project/Session 日志 | `project-log.ts`, `project-session-log.ts`, `log-consistency.ts` | 已完成且有证据 | 并发追加、去重、重启、对账测试 |
| F16 | SSE/事件/恢复 | `server.ts` SSE、`recovery.ts`, `primary-recovery.ts` | 已完成且有证据 | resume/reset/last-event、恢复/对账测试 |
| F17 | 旧审查栈 | `review.ts`, `review-schema.ts`, `review-consensus.ts`, `gpt-reviewer.ts`, `codex-reviewer.ts` | 部分完成 | 多套审查/共识/单模型审查；与 L3-L5 未完全收口 |
| F18 | Evidence L1/L2 | `review-evidence-collector.ts`, `review-evidence-resolver.ts`, `review-evidence-manifest.ts` | 已完成且有证据 | 采集、HEAD/哈希/行号/测试名、伪造/跨仓库/过期测试；HMAC 非身份认证 |
| F19 | L3/L4/L5 审查 | `review-l3.ts`, `review-l4.ts`, `review-l5.ts` | 存在缺陷 | 本地 12/12；真实 Qwen 连续 FORMAT_ERROR，正确案例 BLOCKED；不能放行 |
| F20 | Test/Quality Gate | `test-runner.ts`, `review-test-evidence.ts`, 测试脚本 | 已完成且有证据 | 410/410 历史证据；有两次全量 flake，隔离复跑通过 |
| F21 | 考试引擎/档案 | `ai-exam.ts`, exam archive | 已完成且有证据 | 27 单元、39 题/10 维/隐藏题/档案；22 COMPLETED |
| F22 | 考试中心 UI/API | `dashboard/exam-center.html`, `/api/exams`, `exam-center-view.ts` | 部分完成 | 27 行、5 卡、Electron 通过；无 BOSS 控制/雷达图/复考入口 |
| F23 | 通用审批 | `approvals.ts` | 部分完成 | 风险操作审批；无开发授权单/需求版本/范围/回滚 |
| F24 | 工程规则审批 | `engineering-rules.ts` | 已完成且有证据 | 规则 DRAFT/ACTIVE/审批/冲突测试 |
| F25 | Manual Plan 审批 | `manual-plans.ts` | 部分完成 | 计划版本/批准/执行；与 BOSS 授权中心未统一 |
| F26 | 群聊 UI | `dashboard/group-chat.html/js`, `/api/state` | 已完成且有证据 | Electron 冒烟通过；只是协作入口，不是研发成品 |
| F27 | Settings/Help UI | `dashboard/settings.html/js`, `help.html` | 已完成且有证据 | 设置/权限/预算/规则页面；考试入口已加链接 |
| F28 | Live Preview 成品 | 无 | 未完成 | 只有终端/计划预览；无 Web/Electron/PPT/Excel/图片真实运行预览 |
| F29 | Release/Rollback | 无正式发布中心 | 未完成 | 有构建/发布脚本，无统一 Release Manifest、回滚/BOSS 验收 |
| F30 | BOSS 授权中心 | 无 | 未完成 | DRAFT→APPROVED 等 12 状态、范围/预算/回滚未形成统一实体 |
| F31 | 能力→调度/授权闭环 | `ai-exam.ts` + scheduler 未连接 | 未完成 | 22 个成绩档案可读，但调度器不读；BOSS 允许/限制/禁止未实现 |
| F32 | WorkBuddy/Codex Chat 连接 | `codex-chat.ts`, `workbuddy-gateway.ts` | 部分完成 | Codex CLI 10 模型完成；codex-cli 不支持；WorkBuddy 2/3 BLOCKED |
| F33 | 重复/重叠模块 | 审查、审批、预算、日志、provider probe | 重复或废弃 | 见第五节；不能直接删除，需接口收口 |
| F34 | 分支/worktree 痕迹 | Git | 重复或废弃 | 大量历史 worktree/分支；审计不清理 |
| F35 | Docs/Evidence | `docs/**` | 已完成且有证据 | 319 MD、320 JSON、85 日志；本轮审计证据新增 |
| F36 | 已安装正式应用/正式数据 | 外部安装目录 | 待核实 | 检测到已安装 Multi-AI Studio supervisor 在运行；未连接/未修改，不能当作本仓库状态 |
| F37 | QUAL-002 剩余阻塞 | Provider 运行环境 | 存在缺陷 | 5 个 BLOCKED：限流/CLI 不支持/JSON 截断/本地服务 |
| F38 | 真实审查协议 | Qwen/GPT 真实调用 | 存在缺陷 | Qwen 格式错误；GPT UNKNOWN；正确案例不能 PASS |
| F39 | 全量回归稳定性 | UI-05/JobKeeper | 存在缺陷 | 410/410 最终通过，但此前 6/1 失败；flaky 需修复 |

> 状态计数：13 完成、15 部分、4 未完成、1 待核实、4 缺陷、2 重复=39。

## 三、模块依赖图

```mermaid
graph TD
  CLI[CLI/Server/Management] --> Settings[SettingsCenter]
  CLI --> Store[StateStore]
  CLI --> Orchestrator[Orchestrator]
  Server[Server/API/SSE] --> CLI
  Server --> ExamView[ExamCenterView]
  Orchestrator --> Scheduler[Scheduler/Queue]
  Scheduler --> Executor[TaskExecutor/Worker]
  Executor --> Workspace[Workspace/Worktree]
  Executor --> Permissions[Permissions/Security]
  Executor --> Provider[Provider Adapters]
  Orchestrator --> Store
  Orchestrator --> Logs[Project/Session Logs]
  Orchestrator --> Lease[OrchestrationLease]
  Orchestrator --> Review[Review/Consensus]
  Review --> Evidence[L1 Collector/Manifest]
  Evidence --> Resolver[L2 Resolver]
  Resolver --> L3[L3 Evidence Review]
  L3 --> L4[L4 Dual/Cross Review]
  L4 --> L5[L5 Programmatic Gate]
  Exam[Exam Engine] --> ExamView
  Exam --> Archive[Exam Archive]
  Exam --> Evidence
  Approvals[Approval/Rules/ManualPlan] --> Orchestrator
  Budget[Budget/Cost/Quota] --> Provider
  Context[Context/Memory] --> Orchestrator
  Preview[Live Preview] -. MISSING .-> Orchestrator
  Release[Release/Rollback] -. MISSING .-> L5
  Capability[Capability -> Assignment] -. MISSING .-> Scheduler
```

## 四、BUG 与技术债清单

### P0

1. **B-01 5 个考试单元 BLOCKED**：qwen-turbo 429、codex-cli 不支持、WorkBuddy auto/glm-5.1、Kimi 截断。证据：`qual-002-exam-archive.json`。
2. **B-02 真实 L3 审查不可靠**：Qwen 连续 FORMAT_ERROR；正确案例 BLOCKED。证据：`q003-r3-real-acceptance.json`、`Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md`。
3. **B-03 BOSS 授权中心缺失**：现有 ApprovalService/ManualPlan 不能表达需求版本、范围、预算、回滚、12 状态。
4. **B-04 Live Preview 缺失**：无 Web/Electron/PPT/Excel 真实运行预览，不能把静态图/终端当成品。
5. **B-05 Release/Rollback 缺失**：有构建脚本，但无统一发布清单、版本回退、BOSS 确认。
6. **B-06 能力成绩未接入调度/权限**：22 个完成档案没有被 scheduler/Agent 权限读取。

### P1

7. **B-07 考试中心只读**：无 BOSS 允许/限制/禁止、复考入口、雷达图、历史成绩详情；`/api/exams` 读取 docs 证据文件，不是统一数据层。
8. **B-08 岗位阈值过宽**：22 个完成单元大多 92.4，当前阈值使多个岗位都合格；不能据此任命。
9. **B-09 审查/审批/预算/日志模块重叠**：见第五节。
10. **B-10 全量回归 flake**：UI-05 6 失败、JobKeeper 1 失败；最终 410/410，但需修时序/资源隔离。
11. **B-11 证据身份边界**：Manifest 是 HMAC 哈希链，不是 CA 身份；CollectorIdentity 可声明。
12. **B-12 考试 taskId 未连接到 StateStore Task/Run**：当前 ExamRecord 有 taskId，但未在统一任务表/证据链中落库。
13. **B-13 正式安装版/正式数据未核实**：检测到已安装 supervisor 进程；审计未连接、未修改。

### P2

14. **B-14 文档/版本分叉多**：319 MD、大量 Q/QUAL/Q003/RELEASE 报告，需要唯一索引。
15. **B-15 UI 信息架构分散**：群聊/设置/考试中心/工程中心入口未形成统一控制台。
16. **B-16 Provider 适配仍是“考试脚本级”而非生产统一执行器**：R1 runner 与生产 Provider 适配器存在两套调用路径。

## 五、重复/重叠模块清单（不得直接删除）

| 重叠组 | 文件 | 判断 | 建议 |
|---|---|---|---|
| 审查 | `review.ts`, `review-schema.ts`, `review-consensus.ts`, `independent-review.ts`, `review-l3/l4/l5.ts`, `gpt-reviewer.ts`, `codex-reviewer.ts` | 多代审查/共识/单模型/证据门禁重叠 | 保留兼容层，统一到 EvidenceReview 接口；禁止再建第四套 |
| 审批 | `approvals.ts`, `manual-plans.ts`, `engineering-rules.ts` | 风险审批/计划审批/规则审批是不同域 | 统一“Authorization”投影，不合并存储 |
| 预算/额度 | `budget.ts`, `budget-manager.ts`, `budget-settings.ts`, `token-budget.ts`, `quota-bridge.ts`, `workbuddy-quota.ts` | 成本/预算/Token/额度边界交叉 | 设一个预算聚合服务，保留底层适配 |
| 日志 | `project-log.ts`, `project-session-log.ts`, `log-consistency.ts` | 项目/会话/一致性职责不同 | 明确主日志和派生索引 |
| Provider 探测 | `provider-probe.ts`, `provider-connection-status.ts`, `doctor.ts` | 健康/连接/诊断重叠 | 统一 probe 结果模型 |
| 规划 | `planner.ts`, `ai-planner.ts`, `ai-plan-repair.ts`, `manual-plans.ts` | 动态/修复/手工计划并存 | 以 ManualPlan 作为审批事实源 |
| 考试/能力 | `ai-exam.ts`, `exam-center-view.ts`, QUAL evidence | 引擎与展示分离，尚可 | 增加持久化/审批连接，禁止另建成绩库 |

## 六、缺失连接

1. 需求基线 ↔ 变更审批 ↔ 任务（无统一 Requirement/Change 实体）。
2. 能力档案 ↔ AgentProfile/调度/权限（成绩存在但未消费）。
3. 考试 taskId ↔ StateStore Task/Run/Evidence（当前 local taskId）。
4. L5 门禁 ↔ Release Manifest/回滚（审查通过不等于可发布）。
5. Live Preview ↔ 项目/任务/版本/Git HEAD（无成品版本模型）。
6. BOSS 审批 ↔ Agent 权限/预算/任务范围（现有审批是操作级/计划级）。
7. 预览状态 ↔ SSE/日志/证据（不能追溯“看到的是哪个版本”）。
8. 正式安装版 ↔ 审计仓库状态（当前不能证明安装包=HEAD）。

## 七、未核实项

- 正式安装版是否由该 HEAD 构建、安装数据是否与仓库一致。
- 55 个 AgentProfile 的实际启用/权限是否与 UI 展示一致。
- 所有 75 个 API 的鉴权矩阵、越权边界。
- 5 个 BLOCKED 单元的真实能力；它们不是 0 分。
- 22 个 COMPLETED 的长期稳定性；仅一次考试。
- ClawChat Hub 与 Clawling ClawChat 的组织关系（公开资料 UNKNOWN）。
- 外部 Provider 的长期可用性/价格；本轮未调用真实付费 Provider。

## 八、审计证据

- `docs/evidence/AUDIT-20261129-repo-state.json`（路径/HEAD/工作区/统计/考试状态/进程说明）
- `docs/evidence/qual-002-exam-archive.json`
- `docs/evidence/qual-002-r1-full-regression.log`
- `docs/evidence/qual-002-exam-center-smoke.json`
- `docs/QUAL-002-R1-REPORT.md`（QUAL-002-R1 报告；历史证据）
- `docs/Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md`

## 九、审计边界

- 本轮只在独立审计分支写入 docs/evidence；未改源码、配置、正式数据。
- 检测到外部桌面进程（Codex/WorkBuddy/Doubao/Multi-AI Studio/发布平台），未发现本仓库锁或写任务；审计不抢占。
- 未重新跑测试；410/410 是已提交日志证据，不是审计现场重跑。
- 未调用付费 Provider。
