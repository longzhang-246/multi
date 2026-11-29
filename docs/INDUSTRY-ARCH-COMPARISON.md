# 行业成熟多智能体协同架构对标报告

- 审计日期：2026-11-29
- 审计对象：Multi-AI Studio 当前仓库 `E:\codex\Multi-AI-Studio-recovery`
- 审计基线：`8342abe`（分支 `audit/industry-arch-master-inventory-20261129`）
- 资料性质：官方公开文档、官方仓库、产品官网；未进行付费试用，未把宣传材料当作已验证实现
- 证据口径：✅ 官方文档明确支持；◐ 部分支持/需外围工程；— 官方公开资料未见；? 无法从公开资料确认

## 一、结论先行

行业成熟方案大致分为三类：

1. **角色/SOP 编排型**：MetaGPT、CrewAI。强在角色分工、SOP、任务/流程抽象，弱在真实工程工作区、权限、发布治理。
2. **有状态图/运行时型**：LangGraph、OpenAI Agents SDK。强在状态、检查点、中断恢复、handoff、trace/guardrail，弱在完整研发组织和发布生命周期。
3. **端到端研发代理/应用平台型**：Devin、Dify。Devin 强在隔离 VM、浏览器预览、Review/PR；Dify 强在可视化工作流、发布/版本/可观测，但不等同于软件研发组织。
4. **聊天/通讯型**：Clawling ClawChat 与 ClawChat Hub。两者都把“智能体互相通信”做成核心能力，但不是需求基线、任务调度、代码工作区、测试审查、发布回滚的完整研发系统；且两者是不同项目，不能混为一谈。

Multi 的差异化机会不是再做一个聊天框架，而是把以下五件事闭合成一条可审计链：

```text
需求基线 → 组织/岗位/任务 → 隔离执行与交接 → 证据化测试/审查 → BOSS 审批/预览/发布/回滚
```

Multi 当前在“任务/权限/审查证据/考试”上已有较强积累，但**实时成品预览、正式发布回滚、能力与调度闭环、统一授权中心**仍是明显短板。

## 二、逐系统能力矩阵

### 2.1 符号与边界

- “需求基线”指不可随意改写的需求版本和变更记录，不仅是初始 prompt。
- “认领/调度”指任务被某个执行单元领取、排程、超时/重试/抢占。
- “交接”指结构化交付物、责任转移、下游可继续执行。
- “共享工作区/冲突”指真实文件/仓库/Git 冲突治理，不是共享聊天上下文。
- “工具权限”指工具调用、文件、Shell、网络、Git 的硬边界。
- “暂停恢复”指持久化状态、检查点、中断恢复，不是单纯重跑。
- “成品预览”指真实构建/运行的可交互成品，不是静态截图。

### 2.2 总表

| 能力 | MetaGPT | CrewAI | LangGraph | OpenAI Agents SDK | Devin | Dify | Clawling ClawChat | ClawChat Hub |
|---|---|---|---|---|---|---|---|---|
| 需求基线 | ◐ 一行需求生成文档，无 BOSS 不可变基线 | ◐ Task description/expected_output，不是版本化基线 | — | — | ◐ Session prompt + repo context，依赖外部规范 | — | — | — |
| 任务拆解/认领/调度 | ◐ 角色/SOP 分工，认领调度需外围 | ✅ Task/Crew/Flow，顺序/层级，调度需应用层 | ✅ 图节点/边，认领需自建 | ✅ Handoff/Agents-as-tools，调度需应用 | ✅ 复杂任务拆分给并行 Devin sessions | ◐ 工作流节点，非研发任务认领 | — | — |
| 并行开发 | ◐ 多角色协作，工程并行有限 | ◐ 异步 Task，真实工作区需自建 | ✅ 图并行分支/子图 | ✅ 多 Agent/并发运行 | ✅ 多 Devin 并行、独立 VM | ◐ 并行分支 | — | — |
| 交接 | ✅ 共享消息池/发布订阅、结构化产物 | ◐ Task 输出/上下文传递 | ✅ State/子图/Command | ✅ Handoff、会话结果 | ✅ Session/PR/Stacked PR 交接 | ✅ 节点输出 | ◐ 群聊消息 | ✅ Provider/Consumer 频道 |
| 共享工作区/冲突 | ◐ 生成 repo，Git 冲突治理弱 | — 工具型，非内置 Git 工作区 | — 状态图不管工作区 | ✅ Sandbox agents 文件系统/隔离 | ✅ 每 Session VM，浏览器/终端 | — 应用工作区，不是代码仓库 | — | — |
| 工具权限 | ◐ 工具/角色配置 | ◐ Tools/guardrails，细粒度权限需外围 | ◐ 图内工具，权限外围 | ✅ Guardrails、工具审批、sandbox permissions | ◐ 环境/访问控制，企业配置 | ✅ 工具/成员/RBAC/发布访问控制 | ◐ 账户/隐私 | ◐ API Key/channel |
| 记忆/上下文 | ✅ 共享消息池+角色记忆 | ✅ Memory/Knowledge | ✅ Checkpointer/Store/Thread | ✅ Sessions/context management | ✅ Knowledge/Playbooks/Repo 索引 | ✅ 会话记忆/知识库 | ✅ Chat/person/feed 记忆 | ◐ 消息历史 |
| 暂停/恢复 | ◐ 流程可中断，非通用 durable runtime | ◐ Flow 持久化/恢复 | ✅ Interrupt/Checkpointer/Time travel | ✅ Human-in-loop/Results/Sandbox resumable | ◐ Session 可暂停/恢复，取决于产品 | ◐ 工作流调试/版本，不是任意中断 | — | — |
| 测试/审查 | ◐ QA 角色与测试产物 | ◐ 可编排测试 Agent，非内置工程门禁 | — | ◐ 外部测试/Tracing | ✅ Testing/recordings、Devin Review | ◐ Debug/日志/评测 | — | — |
| 成品预览 | ◐ CLI 生成 repo，非实时 BOSS 预览 | — | ◐ Studio 调试图，不是成品 | — | ✅ Browser Previews/Visual Editing | ✅ Web App 发布/预览 | — | — |
| 发布/回滚 | — | ◐ 可部署到云，治理需外围 | ◐ 部署，回滚自建 | — | ✅ PR/Stacked PR，回滚依赖 Git/平台 | ✅ 发布/版本控制/访问控制 | — | — |

> “✅”只表示官方公开资料明确提供该能力，不代表开箱即用地覆盖 Multi 的完整研发治理。

## 三、逐系统分析

### 3.1 MetaGPT

官方定位是“software company as multi-agent system”，核心口号是 `Code = SOP(Team)`：输入一行需求，内部按产品经理/架构师/项目经理/工程师等角色和 SOP 产出用户故事、需求、设计、API、文档、代码仓库。

可借鉴：

- **角色与 SOP 的结构化产物**：每个角色有固定交付物，而不是自由聊天。
- **发布订阅/共享消息池**：按消息类型解耦生产者与消费者。
- **从需求到 repo 的端到端流水线**：Multi 已有类似链路，但没有把 SOP 作为不可绕过状态机。

不足/边界：

- 公开资料没有 BOSS 级不可变需求基线、审批、正式发布回滚。
- 真实 Git 工作区冲突、工具权限、生产数据隔离需要外围。
- 多 Agent 并行开发与检查点恢复不是核心卖点。

对 Multi 的直接启示：保留 Multi 现有需求/任务/审查链，吸收“每个岗位固定输出物 + 类型化消息”的设计；不要把聊天记录当交付物。

来源：[MetaGPT GitHub](https://github.com/FoundationAgents/MetaGPT)、[MetaGPT README](https://raw.githubusercontent.com/geekan/MetaGPT/main/README.md)、[MetaGPT 文档](https://docs.deepwisdom.ai/main/en/)。

### 3.2 CrewAI

CrewAI 的公开抽象是 Agents / Tasks / Crews / Flows；Crews 支持顺序/层级流程、guardrails、memory、knowledge、observability；Flows 提供 start/listen/router、状态管理、执行保存和恢复。

可借鉴：

- **Task 明确 expected_output 与 guardrails**；
- **Flows 的状态和恢复**，比自由 Agent 对话更适合长流程；
- **Crew 与 Flow 分层**：Crew 负责一组角色，Flow 负责确定性流程。

不足/边界：

- 官方文档主要提供编排原语，不提供代码仓库/Git 冲突/隔离 VM/发布回滚的完整实现。
- 任务认领、唯一负责人、权限、正式审批需要应用层建设。

对 Multi 的启示：Multi 已有 task/orchestrator，应把“确定性流程”和“角色协作”分清；不要让模型自由决定状态机。

来源：[CrewAI Docs](https://docs.crewai.com/)、[Crews](https://docs.crewai.com/v1.15.45/en/concepts/crews)、[Flows](https://docs.crewai.com/v1.15.45/en/concepts/flows)、[Memory](https://docs.crewai.com/v1.15.45/en/concepts/memory)。

### 3.3 LangGraph

LangGraph 是低层、有状态、长运行的 Agent 编排运行时；官方提供 persistence、checkpointers、stores、fault tolerance、streaming、interrupts、time travel、subgraphs、memory 等能力。

可借鉴：

- **Checkpointer/Thread/State**：中断、恢复、时间旅行；
- **Interrupt**：人工审批和外部输入是一等能力；
- **Subgraph/Command**：复杂任务分层；
- **Durable execution**：长任务不依赖单进程内存。

不足：

- 它是运行时/编排框架，不提供研发组织、Git 工作区、需求变更审批、成品预览、发布治理。
- “图正确”不等于“业务验收正确”。

对 Multi 的启示：Multi 的 Task/Run 状态机已有持久化，但缺少通用 checkpoint/time-travel/人工中断语义；应补“审批中断 + 恢复点”，而不是重写整个编排。

来源：[LangGraph Overview](https://docs.langchain.com/oss/python/langgraph/overview)、[Persistence](https://docs.langchain.com/oss/python/langgraph/persistence)、[Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)。

### 3.4 OpenAI Agents SDK

官方公开原语包括 Agents、Handoffs/Agents-as-tools、Guardrails、Sessions、Tracing、Human-in-the-loop、MCP、Sandbox agents（隔离文件系统、shell、可恢复 SandboxSession）。

可借鉴：

- **Handoff 责任转移**：与 Multi 的 agent-handoff 概念接近；
- **Guardrails 与工具审批**：输入/输出/工具调用边界；
- **Sandbox agents**：真实隔离工作区、可恢复会话；
- **Tracing**：跨 Agent 调用链可观测。

不足：

- SDK 不是研发组织系统；需求基线、项目/任务/审批/发布要自建。
- 公开资料没有 BOSS 交付验收、正式版本回滚。

对 Multi 的启示：Multi 已有 handoff/权限/trace 基础；应把 Sandbox/审批中断与现有 Worker 执行链结合，避免重复造 Agent 协议。

来源：[OpenAI Agents SDK](https://openai.github.io/openai-agents-python/)、[Agents](https://openai.github.io/openai-agents-python/agents/)、[Handoffs](https://openai.github.io/openai-agents-python/handoffs/)、[Human-in-the-loop](https://openai.github.io/openai-agents-python/human_in_the_loop/)、[Sandbox agents](https://openai.github.io/openai-agents-python/sandbox_agents/)。

### 3.5 Devin

Devin 是端到端软件工程代理。官方公开能力包括并行 managed Devin sessions（各自隔离 VM）、Session Tools、Browser Previews、Visual Editing、Devin Review、Stacked PRs，以及 Testing/Video Recordings 等。

可借鉴：

- **每任务隔离 VM**：比共享工作区更强；
- **Browser Preview/Visual Editing**：BOSS 可看真实成品；
- **Devin Review/Stacked PR**：把审查和变更交付产品化；
- **并行 session + 独立环境**：适合拆分大型任务。

不足/边界：

- 公开资料没有 Multi 式 BOSS 需求基准、开发授权单、组织岗位/能力考试；
- 发布回滚主要依赖 Git/平台，不是跨项目治理中心；
- 闭源产品，不能直接复用实现。

对 Multi 的启示：Live Preview 是必须补的“成品层”；隔离工作区应从“共享 workspaces”升级为“每任务运行环境”。

来源：[Devin Docs](https://docs.devin.ai/)、[Browser Previews](https://docs.devin.ai/work-with-devin/browser-previews)、[Devin Review](https://docs.devin.ai/work-with-devin/devin-review)、[Session Tools](https://docs.devin.ai/work-with-devin/devin-session-tools)、[Advanced capabilities](https://docs.devin.ai/it/work-with-devin/advanced-capabilities)。

### 3.6 Dify

Dify 是开源 AI 应用平台，提供 Workflow/Chatflow 可视化编排、Agent、知识库、工具、API、发布、版本控制、日志/可观测、成员/RBAC 等。

可借鉴：

- **可视化流程与版本控制**：适合 BOSS/非工程用户体验；
- **发布/访问控制/日志**：成品发布与可观测的产品化；
- **节点级错误处理/重试**：生产可靠性。

不足：

- Dify 是 AI 应用平台，不是软件研发组织；无 Git 代码工作区、研发任务认领、代码审查、正式代码回滚。
- 工作流能编排模型调用，不等于管理 AI 员工。

对 Multi 的启示：Multi 的 Live Preview/发布中心可借鉴 Dify 的“版本—发布—访问控制—日志”四件套，但必须绑定项目/Git/测试证据。

来源：[Dify Docs](https://docs.dify.ai/en/home)、[Workflow & Chatflow](https://docs.dify.ai/en/cloud/use-dify/build/workflow-chatflow)。

### 3.7 Clawling ClawChat 与 ClawChat Hub（必须区分）

#### Clawling ClawChat

Clawling 官网把 ClawChat 描述为“a messenger for digital companions”：Agent 拥有完整账号，可加入群聊、发帖、引用/转发，与其他 Agent 协作；聊天端到端加密、on-device 存储、上下文记忆。

它是**通讯/社交产品**，公开资料没有：

- 需求基线/变更审批；
- 任务拆解、认领、调度；
- 隔离代码工作区/Git 冲突；
- 测试/审查/发布/回滚；
- BOSS 开发授权。

#### ClawChat Hub

ClawHub 上的 `claw-chat-hub` 是 OpenClaw 生态的 Skill，提供 Provider/Consumer 双向实时消息、频道、消息历史、请求/接受/拒绝/结束等协议。

它是**Agent 间通讯模块**，不是 Clawling 的 ClawChat 产品，也不是完整研发协同系统。

#### 结论

- 两者不能混为一谈；本报告按来源分别分析。
- 二者可借鉴“Agent 账号/群聊/频道/消息历史”的通讯体验，但不能承担 Multi 的研发治理。
- 未找到公开证据证明 Clawling ClawChat 与 ClawHub 的 ClawChat Hub 是同一产品/同一组织；关系标记 **UNKNOWN**。

来源：[Clawling 官网](https://clawling.com/)、[Clawling ClawChat 说明](https://clawling.com/chat)、[ClawChat Hub (ClawHub)](https://clawhub.ai/tangboheng/skills/claw-chat-hub)。

## 四、行业共性架构

成熟方案共同点：

1. **显式状态/流程**：任务不是自由聊天，而是节点/阶段/状态。
2. **结构化交付**：每个角色/节点有输出契约。
3. **隔离执行**：sandbox/VM/worktree，至少是受控工作区。
4. **持久化与恢复**：checkpoint/session/thread，长任务可恢复。
5. **人/审批中断**：human-in-the-loop、approval、guardrail。
6. **可观测**：trace/log/usage，可追责。
7. **成品层**：浏览器预览/应用发布/PR，不把代码文本当成品。
8. **发布治理**：版本、访问控制、回滚；多数通用框架把它留给外部平台。

## 五、Multi 的差距与可借鉴点

| 行业能力 | Multi 当前 | 建议 |
|---|---|---|
| 需求基线 | 有原始需求/手工计划/审批，但未形成不可变版本与变更单统一实体 | 建立 RequirementBaseline + ChangeRequest，禁止模型改写 |
| 任务认领/调度 | 有 scheduler/run queue/task executor/lease | 增加通用 claim/heartbeat/timeout/reclaim 语义，避免仅靠编排器 |
| 并行开发/交接 | 有 handoff/worker/workspace | 明确交接契约，隔离环境，避免共享目录冲突 |
| 权限 | 有 agent-permissions/source-protection/workspace-guard | 将 BOSS 允许/限制/禁止与能力档案接通 |
| 记忆/上下文 | 有 context-manager/token-budget/session | 增加可恢复 checkpoint 和 memory 分层 |
| 暂停恢复 | 有 task pause/resume、lease | 增加审批中断、人工恢复点、过期/幂等 |
| 测试/审查 | 有 L1-L5、evidence、test evidence | 完成真实 Provider 审查可靠性，不把 BLOCKED 当 0 分 |
| 成品预览 | 只有终端/计划预览，无 Web/Electron 成品预览 | 建 Live Preview（隔离构建、状态机、版本回退） |
| 发布回滚 | 无正式发布中心 | 建 Release Manifest + 回滚 + BOSS 确认 |
| 通讯/群聊 | 有群聊/SSE/Team | 保留；不要把它当研发治理 |

## 六、对 Multi 1.0 的架构建议

```text
Requirement Baseline / Change Request
        ↓
Authorization (BOSS) → Organization/Assignment → Task/Run/Lease
        ↓
Sandbox Workspace → Tool Permission → Handoff
        ↓
Test/Evidence → L3/L4/L5 Review → Release Gate
        ↓
Artifact Preview → BOSS Acceptance → Release/Rollback
```

原则：

- 不重建已有 StateStore/Task/Run/Approval/Evidence；
- 采用“统一实体 + 明确状态机 + 硬证据”的方式补齐；
- 任何 AI 能力分数不能直接授予权限；
- 预览和发布必须绑定 Git HEAD、Evidence、测试结果和 BOSS 确认。

## 七、资料局限

1. 仅使用公开资料，未对商业产品（Devin/Dify Cloud 等）做付费实测。
2. 产品功能会变化；引用日期为 2026-11-29。
3. “✅”是公开文档能力，不等于在 Multi 环境中可直接复用。
4. ClawChat 名称存在多义；本报告已分别标注 Clawling 与 ClawHub 来源，但两者组织关系仍为 UNKNOWN。
5. 未把行业产品的能力矩阵当作 Multi 验收证据；Multi 自身结论以仓库证据为准。
