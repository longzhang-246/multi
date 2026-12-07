# Multi-AI Studio 1.0 需求追踪矩阵

- 基线：8342abe；审计分支：audit/industry-arch-master-inventory-20261129
- 需求总数：77
- 来源：用户明确 67；架构建议 7；待确认 3
- 状态：DONE 16；PARTIAL 42；NOT_STARTED 14；DEFECT 2；DUPLICATE 1；UNKNOWN 2
- 功能单元覆盖：39/39
- 此前完全遗漏：11

## 字段说明

- **来源**：USER=用户明确；ARCH=架构师建议，不等于用户已确认；PENDING=待 BOSS 确认验收口径。
- **状态**：DONE 需有实现+测试/真实证据；PARTIAL 不得当 DONE；NOT_STARTED 未实现；DEFECT 有可复现缺陷；DUPLICATE 重复/废弃；UNKNOWN 当前无法核实。
- **功能单元**：对应 MULTI-MASTER-INVENTORY 的 F01-F39。
- 证据路径可能是历史报告/日志；审计本轮未重新运行测试。

## 矩阵

| 需求编号 | 一级系统 | 需求 | 来源 | 状态 | 功能单元 | 实现位置 | 证据 | 依赖 | 优先级 | 验收标准 |
|---|---|---|---|---|---|---|---|---|---|---|
| REQ-M01-001 | M01 | 保存完整原始需求且不能被成员聊天覆盖 | USER | PARTIAL | F23/F25 | manual-plans.ts, approvals.ts, docs | docs/MULTI-1.0-UNIFIED-REQUIREMENTS-BASELINE.md | M10-001 | P0 | 原始需求版本可追溯、变更需记录；当前无统一 Requirement 实体 |
| REQ-M01-002 | M01 | 需求版本与变更建议记录 | USER | PARTIAL | F23/F25 | manual-plans.ts | docs/QUAL-002-R1-REPORT.md | M01-001 | P0 | 新增/修改/删除/原因/确认可查询 |
| REQ-M01-003 | M01 | 讨论与正式开发授权分离 | USER | PARTIAL | F23/F25 | approvals.ts, manual-plans.ts | docs/Q003-R3-L3-L4-L5-REPORT.md | M01-002 | P0 | 未 APPROVED 不得创建正式开发 Run |
| REQ-M01-004 | M01 | BOSS 开发审批单与 12 状态 | USER | NOT_STARTED | F30 | 无 | docs/MULTI-REMAINING-WORK.md RW-003 | M01-003 | P0 | 状态机/范围/预算/负责人/回滚方案齐全 |
| REQ-M01-005 | M01 | 开发方案含拆分/分工/预算/验收/回滚 | USER | PARTIAL | F23/F25 | manual-plans.ts, budget*.ts | docs/QUAL-002-EXAM-REPORT.md | M01-004 | P0 | 方案可审批且与任务一致 |
| REQ-M01-006 | M01 | BOSS 对最终成果与发布确认 | USER | NOT_STARTED | F29/F30 | 无 | docs/MULTI-REMAINING-WORK.md RW-007 | M01-004,M12-003 | P0 | BOSS 批准才可发布/验收 |
| REQ-M02-001 | M02 | GPT 理解和结构化拆分需求 | USER | PARTIAL | F17/F09 | gpt-supervisor.ts, ai-planner.ts | docs/Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md | M01-001 | P0 | 计划含任务/依赖/验收 |
| REQ-M02-002 | M02 | 任务分配与唯一负责人 | USER | PARTIAL | F08/F09 | scheduler.ts, orchestrator.ts | docs/QUAL-002-R1-REPORT.md | M05-001 | P0 | 每个任务一个负责人 |
| REQ-M02-003 | M02 | 架构冲突/重复建设识别 | ARCH | PARTIAL | F17 | review-consensus.ts, gpt-reviewer.ts | docs/MULTI-MASTER-INVENTORY.md | M02-001 | P1 | 评审记录能指出冲突/重复 |
| REQ-M02-004 | M02 | GPT 不得自动拥有总指挥权限 | USER | PARTIAL | F05 | agent-permissions.ts | docs/INDUSTRY-ARCH-COMPARISON.md | M04-005 | P0 | 无 BOSS 授权不得改岗位/发布 |
| REQ-M02-005 | M02 | GPT 独立审查不得覆盖质量门禁失败 | USER | PARTIAL | F19 | review-l4.ts, review-l5.ts | docs/Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md | M08-003 | P0 | 失败状态保留、双审查不互相覆盖 |
| REQ-M03-001 | M03 | 自动读取全部已接入 AI 执行单元 | USER | DONE | F02/F21 | settings-center.ts, qual-001-inventory.js | docs/evidence/qual-001-ai-inventory.json | M02-001 | P0 | Provider/模型/Agent 含禁用项，27/27 映射 |
| REQ-M03-002 | M03 | 区分 Provider/模型版本/执行方式 | USER | DONE | F02/F21 | ai-exam.ts, inventory | docs/evidence/qual-001-ai-inventory.json | M03-001 | P0 | API/CLI 分开，模型版本分开 |
| REQ-M03-003 | M03 | 十项基础考试与真实评分 | USER | PARTIAL | F21/F37 | ai-exam.ts, qual-002 runner | docs/evidence/qual-002-exam-archive.json | M03-001 | P0 | 27 单元均有状态；22 完成、5 BLOCKED |
| REQ-M03-004 | M03 | 代码/测试/审查岗位实际工程证据 | USER | PARTIAL | F21/F22 | qual-002 runner, review-evidence | docs/evidence/qual-002-exams.json | M03-003 | P0 | 真实代码/测试/Evidence，不是只文本 |
| REQ-M03-005 | M03 | 隐藏题和专项能力测试 | USER | PARTIAL | F21 | ai-exam.ts BASE_EXAM_BANK | docs/evidence/qual-002-r1-retries.json | M03-003 | P0 | 隐藏需求保持、空测试/伪造证据/正确误拒等 |
| REQ-M03-006 | M03 | 永久成绩档案，追加不覆盖 | USER | DONE | F21 | ai-exam.ts ExamArchive | docs/evidence/qual-002-exam-archive.json | M03-003 | P0 | 历史记录 44 条，旧成绩保留 |
| REQ-M03-007 | M03 | 单项复考与能力趋势 | USER | PARTIAL | F21/F22 | ExamArchive.profile, exam-center-view | docs/evidence/qual-002-exam-center-smoke.json | M03-006 | P1 | 单项复考入口、历史对比 |
| REQ-M03-008 | M03 | BOSS 设置允许/限制/禁止并按档案派单 | USER | NOT_STARTED | F31/F22 | 无 | docs/MULTI-REMAINING-WORK.md RW-004/RW-009 | M03-007,M04-002 | P0 | 调度前检查档案+权限，无自动任命 |
| REQ-M04-001 | M04 | 固定岗位职责/准入/权限/退出 | USER | PARTIAL | F04/F21 | ai-exam.ts ROLE_DEFINITIONS | docs/QUAL-002-R1-REPORT.md | M03-003 | P0 | 10 岗位有标准，阈值待校准 |
| REQ-M04-002 | M04 | 按真实考试结果分配岗位 | PENDING | NOT_STARTED | F31 | 无 | docs/MULTI-REMAINING-WORK.md RW-010 | M03-007,M03-008 | P0 | 成绩映射岗位，BOSS 确认，不按品牌 |
| REQ-M04-003 | M04 | 唯一负责人与工作边界 | USER | PARTIAL | F08/F09 | scheduler.ts, orchestrator.ts | docs/QUAL-002-EXAM-REPORT.md | M05-001 | P0 | 任务无多负责人，边界清晰 |
| REQ-M04-004 | M04 | 成员替换不改变统一机制 | USER | PARTIAL | F04/F06 | types.ts, settings-center.ts | docs/MULTI-MASTER-INVENTORY.md | M04-003 | P1 | 替换后任务/规则/证据不丢 |
| REQ-M04-005 | M04 | 成员不得自行扩大权限 | USER | DONE | F05 | agent-permissions.ts | docs/QUAL-002-R1-REPORT.md | M13-001 | P0 | 权限 caps/负向测试通过 |
| REQ-M04-006 | M04 | 能力档案关联 Agent ID，不建第二注册表 | ARCH | PARTIAL | F04/F21 | ai-exam.ts, settings-center.ts | docs/QUAL-001-EXAM-ARCHITECTURE.md | M03-001 | P1 | AgentProfile 可追溯，不另建 registry |
| REQ-M05-001 | M05 | 自动理解、拆解并建依赖 | USER | PARTIAL | F09 | orchestrator.ts, plan-validator.ts | docs/QUAL-002-R1-REPORT.md | M02-001 | P0 | 依赖 DAG 可执行、可验收 |
| REQ-M05-002 | M05 | 能力匹配与自动分配 | USER | NOT_STARTED | F31 | 无 | docs/MULTI-REMAINING-WORK.md RW-004 | M03-007,M04-002 | P0 | 候选来自能力档案，BOSS 可覆盖 |
| REQ-M05-003 | M05 | 并行开发 | USER | PARTIAL | F08/F09 | scheduler.ts, run-queue.ts | docs/QUAL-002-EXAM-REPORT.md | M05-001 | P0 | 并行任务隔离、无串审计 |
| REQ-M05-004 | M05 | 文件冲突与共享工作区治理 | USER | PARTIAL | F11 | workspace.ts, workspace-guard.ts | docs/MULTI-MASTER-INVENTORY.md | M05-003 | P0 | 冲突检测/合并/隔离有测试 |
| REQ-M05-005 | M05 | 交接、失败重试、暂停恢复 | USER | PARTIAL | F06/F09 | agent-handoff-coordinator.ts, orchestration-lease.ts | docs/Q003-R3-L3-L4-L5-REPORT.md | M05-003 | P0 | 交接契约、幂等重试、恢复点 |
| REQ-M05-006 | M05 | 独立测试/审查/退回/最终交付 | USER | PARTIAL | F19/F20 | review*.ts, test-runner.ts | docs/Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md | M08-003 | P0 | 测试/审查与交付状态一致 |
| REQ-M06-001 | M06 | 项目/任务 ID 和状态 | USER | DONE | F07 | store.ts, state-machine.ts | docs/QUAL-002-R1-REPORT.md | M13-001 | P0 | 全部任务有 ID/状态 |
| REQ-M06-002 | M06 | 任务历史/查询/执行记录 | USER | DONE | F07/F15 | store.ts, project-log.ts | docs/Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md | M06-001 | P0 | 历史可查询、不覆盖 |
| REQ-M06-003 | M06 | 原子状态机与重启恢复 | USER | DONE | F07/F12/F16 | state-machine.ts, orchestration-lease.ts | docs/QUAL-002-R1-REPORT.md | M06-001 | P0 | 非法转换拒绝、重启恢复 |
| REQ-M06-004 | M06 | 计划版本与人工审批 | USER | PARTIAL | F25 | manual-plans.ts | docs/MULTI-MASTER-INVENTORY.md | M01-003 | P1 | 版本/批准/拒绝/执行可追溯 |
| REQ-M06-005 | M06 | 项目/任务 UI 与 API | USER | PARTIAL | F01/F26/F27 | server.ts, dashboard | docs/evidence/qual-002-exam-center-smoke.json | M06-001 | P1 | 页面/接口覆盖主要流程 |
| REQ-M06-006 | M06 | Task/Run/Evidence/Exam 统一追溯 | ARCH | PARTIAL | F07/F18/F21 | store.ts, review-evidence-types.ts | docs/evidence/qual-002-exams.json | M06-002,M08-001 | P0 | 同一 taskId 可反查证据/考试 |
| REQ-M07-001 | M07 | 在隔离仓库真实改代码 | USER | PARTIAL | F11/F09 | worker, workspace, qual-002 runner | docs/evidence/qual-002-exams.json | M05-003 | P0 | 真实文件/提交/测试，不是报告 |
| REQ-M07-002 | M07 | 构建、运行、终端与失败处理 | USER | PARTIAL | F09/F10 | exec.ts, task-executor.ts | docs/QUAL-002-R1-REPORT.md | M07-001 | P0 | 命令退出码/输出/失败状态 |
| REQ-M07-003 | M07 | 覆盖所有 Provider/模型执行单元 | USER | PARTIAL | F03 | providers/*, qual-002 runner | docs/evidence/qual-002-exam-archive.json | M03-003 | P0 | 22/27 完成；5 BLOCKED 有原因 |
| REQ-M07-004 | M07 | Codex/WorkBuddy/外部 CLI 连接 | USER | PARTIAL | F32 | codex.ts, workbuddy-gateway.ts | docs/evidence/qual-002-r1b-retries.json | M07-003 | P1 | CLI/健康检查/错误分类 |
| REQ-M07-005 | M07 | 每任务隔离工作区/成品环境 | USER | PARTIAL | F11 | workspace.ts | docs/MULTI-MASTER-INVENTORY.md | M07-001 | P0 | 无跨任务污染；VM/容器未实现 |
| REQ-M07-006 | M07 | 工具与文件权限硬边界 | USER | DONE | F05 | agent-permissions.ts, workspace-guard.ts | docs/QUAL-002-R1-REPORT.md | M13-001 | P0 | 拒绝路径穿越/危险命令/越权 |
| REQ-M08-001 | M08 | Evidence Collector | USER | DONE | F18 | review-evidence-collector.ts | docs/Q003-R3-L3-L4-L5-REPORT.md | M06-002 | P0 | Git/diff/切片/测试/构建证据 |
| REQ-M08-002 | M08 | Evidence Resolver + Manifest | USER | DONE | F18 | review-evidence-resolver.ts, manifest.ts | docs/Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md | M08-001 | P0 | 伪造/过期/跨仓库拒绝；签名链 |
| REQ-M08-003 | M08 | L3 独立审查 | USER | DEFECT | F19/F38 | review-l3.ts | docs/Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md | M08-002 | P0 | 真实 Qwen 连续 FORMAT_ERROR；正确案例 BLOCKED |
| REQ-M08-004 | M08 | L4 双 AI 交叉复核 | USER | DEFECT | F19/F17 | review-l4.ts | docs/Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md | M08-003 | P0 | 交叉复核有漏检；不能覆盖原失败 |
| REQ-M08-005 | M08 | L5 程序化门禁 | USER | PARTIAL | F19/F20/F39 | review-l5.ts | docs/Q003-R3-L3-L4-L5-REPORT.md | M08-003,M08-004 | P0 | PASS/BLOCKED/REJECTED 由证据+测试 |
| REQ-M08-006 | M08 | 防虚假测试/伪造证据/错误批准 | USER | PARTIAL | F18/F19 | resolver, review gate | docs/Q003-R3-STAGE3-REAL-RELIABILITY-REPORT.md | M08-001 | P0 | 伪造/空测试/错误批准专项；部分未完成 |
| REQ-M08-007 | M08 | 审查与 Git HEAD 绑定 | USER | DONE | F18/F19 | review-evidence-resolver.ts | docs/Q003-R3-L3-L4-L5-REPORT.md | M08-001 | P0 | HEAD 变化旧审查失效 |
| REQ-M08-008 | M08 | 空测试/假通过/正确误拒/长任务/交接/隐藏 BUG 专项 | USER | NOT_STARTED | F20/F21 | 无独立专项 | docs/MULTI-REMAINING-WORK.md RW-008 | M08-006 | P0 | 每项独立评分证据 |
| REQ-M08-009 | M08 | 审查/审批/预算/日志模块去重收口 | ARCH | DUPLICATE | F33 | review*, approvals*, budget*, logs | docs/MULTI-MASTER-INVENTORY.md | M08-003 | P1 | 统一接口、保留兼容层、回归通过 |
| REQ-M09-001 | M09 | Web 成品实时预览 | USER | NOT_STARTED | F28 | 无 | docs/MULTI-REMAINING-WORK.md RW-006 | M07-005 | P0 | 真实构建/启动/交互 |
| REQ-M09-002 | M09 | Electron 成品实时预览 | USER | NOT_STARTED | F28 | 无 | docs/MULTI-REMAINING-WORK.md RW-006 | M07-005 | P0 | 真实窗口/状态/可操作 |
| REQ-M09-003 | M09 | 图片/PPT/Excel 预览 | USER | NOT_STARTED | F28 | 无 | docs/MULTI-REMAINING-WORK.md RW-006 | M09-001 | P1 | 至少真实渲染一种并扩展接口 |
| REQ-M09-004 | M09 | 成员/任务/版本切换、实时刷新、回退 | PENDING | NOT_STARTED | F28 | 无 | docs/MULTI-REMAINING-WORK.md RW-006 | M09-001 | P0 | 预览绑定任务/Agent/Git/Evidence |
| REQ-M09-005 | M09 | 真实状态机与隔离安全 | USER | NOT_STARTED | F28 | 无 | docs/MULTI-REMAINING-WORK.md RW-006 | M09-001 | P0 | BUILDING/LIVE/ERROR/STOPPED；不接触正式数据/Key |
| REQ-M10-001 | M10 | 需求锁定、版本与变更审批 | USER | PARTIAL | F23/F25 | manual-plans.ts | docs/MULTI-REMAINING-WORK.md RW-003 | M01-001 | P0 | 变更需 BOSS，原始版本保留 |
| REQ-M10-002 | M10 | 成员聊天不改变需求，UNKNOWN 标记 | USER | PARTIAL | F25/F21 | manual-plans.ts, ai-exam prompt | docs/QUAL-002-R1-REPORT.md | M10-001 | P0 | 错误消息干扰测试，未授权信息不改需求 |
| REQ-M10-003 | M10 | 65/70/75 上下文阈值 | USER | DONE | F13 | context-config.ts, context-manager.ts | docs/QUAL-002-EXAM-REPORT.md | M06-001 | P0 | 阈值测试通过 |
| REQ-M10-004 | M10 | 新会话继承任务上下文和历史决策 | USER | PARTIAL | F13 | context-manager.ts | docs/MULTI-MASTER-INVENTORY.md | M10-003 | P0 | 续接不丢任务/证据/决策 |
| REQ-M10-005 | M10 | 项目记忆/技术决策/BUG/修复记录 | USER | PARTIAL | F15/F11 | project-log.ts, project-session-log.ts | docs/MULTI-MASTER-INVENTORY.md | M06-002 | P1 | 可查询、可关联任务/证据 |
| REQ-M11-001 | M11 | 记录 AI 工作成果/成功率/返工率 | USER | PARTIAL | F21/F15 | ExamArchive, project logs | docs/evidence/qual-002-exam-archive.json | M03-006 | P1 | 按执行单元/Agent 可追溯 |
| REQ-M11-002 | M11 | 记录任务 Token 和费用 | USER | DONE | F14 | budget-manager.ts, cost-policy.ts | docs/Q003-REAL-MULTI-AI-COLLABORATION-REPORT.md | M06-001 | P0 | 每个调用有 usage/cost 或 unknown |
| REQ-M11-003 | M11 | 能力历史对比和趋势 | USER | PARTIAL | F21/F22 | ExamArchive.profile | docs/evidence/qual-002-exam-center-smoke.json | M03-006 | P1 | 历史成绩不覆盖，趋势可查 |
| REQ-M11-004 | M11 | 费用历史/未知价格不伪造 | USER | PARTIAL | F14/F27 | cost-report.ts, budget*.ts | docs/QUAL-002-R1-REPORT.md | M11-002 | P1 | 未知成本独立，不写 0 |
| REQ-M12-001 | M12 | 开发版与正式版隔离 | USER | PARTIAL | F29 | scripts/release*, workspaces | docs/MULTI-MASTER-INVENTORY.md | M07-005 | P0 | 开发/正式目录与数据隔离 |
| REQ-M12-002 | M12 | 版本号、构建指纹、发布证据 | USER | PARTIAL | F29 | scripts/build-windows-release.ps1 | docs/MULTI-MASTER-INVENTORY.md | M12-001 | P1 | 构建哈希/版本/HEAD 可追溯 |
| REQ-M12-003 | M12 | 发布前验收与 BOSS 批准 | USER | NOT_STARTED | F29/F30 | 无统一中心 | docs/MULTI-REMAINING-WORK.md RW-007 | M01-006,M08-005 | P0 | 无批准不得发布 |
| REQ-M12-004 | M12 | 备份、失败回滚、保留历史版本 | PENDING | NOT_STARTED | F29 | 无统一中心 | docs/MULTI-REMAINING-WORK.md RW-007 | M12-003 | P0 | 可回滚到稳定版本，历史不删除 |
| REQ-M12-005 | M12 | Release Manifest 与签名链 | ARCH | NOT_STARTED | F29 | 无 | docs/MULTI-REMAINING-WORK.md RW-007 | M12-003,M08-002 | P1 | 版本/commit/evidence/test/review/approval 绑定 |
| REQ-M12-006 | M12 | 发布包与 Git HEAD/安装版对应 | ARCH | UNKNOWN | F36 | 无审计结论 | docs/MULTI-MASTER-INVENTORY.md | M12-002 | P1 | 安装包可追溯到 commit |
| REQ-M13-001 | M13 | 权限硬边界/路径/命令/网络 | USER | DONE | F05 | agent-permissions.ts, security.ts | docs/QUAL-002-R1-REPORT.md | M06-001 | P0 | 越权拒绝有测试 |
| REQ-M13-002 | M13 | API 鉴权矩阵/越权测试 | ARCH | UNKNOWN | F01 | server.ts auth | docs/MULTI-MASTER-INVENTORY.md | M13-001 | P1 | 75 路由逐项鉴权；当前未全面核实 |
| REQ-M13-003 | M13 | API Key/秘密不泄露 | USER | DONE | F05/F14 | security.ts, settings-center.ts | docs/QUAL-002-R1-REPORT.md | M13-001 | P0 | 脱敏/DPAPI/错误不输出 key |
| REQ-M13-004 | M13 | 审计日志/SSE/恢复 | USER | DONE | F15/F16 | project-log.ts, server SSE | docs/QUAL-002-R1-REPORT.md | M06-002 | P0 | 事件/恢复/对账测试 |
| REQ-M13-005 | M13 | 不修改正式数据、健康检查、故障恢复 | USER | PARTIAL | F06/F24/F34/F35/F36 | doctor.ts, agent-health.ts | docs/MULTI-MASTER-INVENTORY.md | M12-001 | P0 | 正式数据隔离、健康/故障证据 |

