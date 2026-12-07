# Multi-AI Studio 2.0 寮€鍙戣繘搴?
鍩虹嚎锛?.0.8 (`2fdfc57`)
寮€鍙戝垎鏀細`feature/v2.0-development`
寮€鍙?Worktree锛歚E:\codex\Multi-AI-Studio-2.0-dev`

## 鐘舵€?
| 妯″潡 | 鐘舵€?| 澶囨敞 |
| --- | --- | --- |
| 婧愮爜/鍩虹嚎淇濇姢 | 瀹屾垚 | 1.0.8 婧愮爜銆佸畨瑁呯増銆佺敤鎴锋暟鎹湭淇敼 |
| 璇勪及鎶ュ憡 | 瀹屾垚 | 宸叉湁涓や唤璇勪及鎶ュ憡 |
| Schema v2 鍥㈤槦妯″瀷 | 杩涜涓?| Team/Project 瀛楁涓庡吋瀹硅縼绉?|
| 椤圭洰婧愮爜鐩綍/鍥㈤槦/璐熻矗浜?| 寰呭紑濮?| API 涓?UI |
| 椤圭洰鑱婂ぉ瀹?AgentMessage | 寰呭紑濮?| |
| 浠诲姟鍒嗘敮/杩涘害/浠诲姟涓績 | 寰呭紑濮?| 澶嶇敤 WorkspaceManager |
| 椤圭洰绾?Agent 棰勮 | 寰呭紑濮?| 浜嬩欢椹卞姩 |
| 瑙掕壊涓诲/鎺ョ | 寰呭紑濮?| 澶嶇敤 Handoff |
| 浜斿眰棰勭畻 | 寰呭紑濮?| |
| 鍥炲綊/瀹夎鍖?| 寰呭紑濮?| 涓嶈鐩?1.0.8 |

## 妫€鏌ョ偣

- `2fdfc57`锛?.0.8 鍩虹嚎锛圥rovider 鐪熷疄楠岃瘉淇锛?- 鏈浠庤鎻愪氦鍒涘缓 `feature/v2.0-development`

- 团队/项目基础：Schema v2、Team CRUD、项目 team/lead 绑定、已有 Git 目录校验、项目创建 UI 初版。


- 聊天基础：项目隔离 ConversationStore、用户消息、Agent 消息 API、项目聊天弹窗。
- 进度基础：taskProgress/projectProgress、真实阶段/百分比、任务卡进度条。


- 预览基础：/api/projects/:id/activity、全屏动态 Agent 节点、真实项目事件列表。


- 当前检查点：b0035ae；此前完整回归 300/300（fe88b22），预览变更后专项 3/3。
- 重要边界：动态 Provider 身份、角色主备/全不可用暂停、五层预算、语义化任务分支、AI 聊天回复仍未完成，不能宣称 2.0 完成。


- 执行路径：AgentRuntime 通过 server providerFactory 优先使用设置中保存的 Provider API Key/Base URL/Model；环境变量仅在无保存凭据时兼容。完整回归 300/300。


- 动态首页：首页卡片从默认团队 members 生成，不再固定四张；Provider/Model/状态/任务按 Agent 渲染。
- 执行路径：保存的 Provider 凭据已接入 AgentRuntime，环境变量作为兼容回退。


- 团队编辑器：项目创建弹窗支持勾选多个 Agent，保存为新团队并立即选用。
- 动态首页与项目 hub 已接入；下一步继续角色主备、预算和任务分支。


- 任务分支：新任务使用 task/{slug}-{id} 分支；旧 agent/{taskId} 分支仍兼容；项目有未提交修改时拒绝创建新 Worktree并保护现场。


- 完整回归：301/301 PASS（ad4eaf5，含任务分支/脏工作区保护）。


- 项目预算：Usage 记录 projectId，BudgetGuard 增加 projectUsage/preflightProject；未知成本阻断。完整回归 302/302。
- 任务分支：语义化 task/*、旧 agent/* 兼容、未提交修改保护；相关专项与完整回归通过。


- Agent 预算：AgentRuntime 读取 AgentProfile.budgetUsd，按 agentId 累计 Usage 阻断；项目/Agent 预算专项测试通过。


- 完整回归：303/303 PASS（122d5d8，含项目/Agent 预算）。


- Provider 预算：BudgetManager 读取 cost-policy.providers 限额，调用前按 Provider 日调用/费用阻断。完整回归 304/304。


- 项目级角色顺序：项目团队成员的 Provider 顺序注入 takeoverPreference，故障接管优先使用项目团队；完整回归 304/304。


- Provider 实例身份：Task 增加 providerId，Agent 选择结果携带具体 Provider 实例，AgentRuntime 工厂按 providerId 选配置；完整回归 305/305。


- 角色主备链：Team.assignments 持久化 primary/fallback，项目调度按链选择；完整回归 306/306。


- 全备用不可用：Handoff 生成后 Task 明确 Blocked，写 takeover_exhausted_paused 事件并保留 checkpoint；完整回归 306/306。


- Schema v2 迁移/回滚：migrateStateV2/rollbackStateV2 + scripts/migrate-v2.js，先备份、只加字段/ID、保留 Usage/Task/Run；完整回归 307/307。正式用户迁移仍需确认。


- 项目聊天 AI 回复：用户消息可触发负责人真实模型调用，带项目/Agent/模型预算、Usage、消息落库；本地 HTTP 测试通过。


- 完整回归重跑：308/308 PASS（c6aee76，含迁移、聊天真实回复、预算）。


- 实时预览节点：进度模型携带 agentProfileId/agentName，节点显示该 Agent 自己的当前任务阶段；完整回归基线 308/308，改动后 build/专项通过。


- 主 Agent 恢复：新增 primary-recovery API/记录，活动 Run 时拒绝切回；完整回归 308/308（改动前），专项通过。


- 合并 Codex 1.0.8 价格/Provider 验证修复（fix/1.0.8-软件问题 4fc6f10）；解决 budget-manager/server 冲突，完整回归 312/312。


- Provider UI：设置页补齐 Claude/豆包/自定义选项；doubao/custom 走 OpenAI 兼容执行；Claude 运行时明确拒绝而非错误协议静默调用。


- Claude 原生 Messages Adapter + ModelRegistry 动态注册（claude/doubao/custom）；完整回归 313/313。


- Task 团队快照：teamId/teamSnapshot（成员、主备链、负责人、捕获时间）在任务分配时锁定，后续团队变更不影响运行任务。


- Connector 架构：统一 ExternalConnector/ConnectorRegistry + /api/connectors；Codex 健康检查复用，Lobster/WorkBuddy 明确 not_configured；完整回归 314/314。


- 聊天上下文摘要：确定性 summary API/UI（消息数、参与者、最近用户/Agent）；完整回归 315/315。


- 项目聊天 @Agent：按团队 Agent 名称解析 @，由被 @ 的 Agent 产生真实回复并记录其 Usage/预算。


- 主 Agent 恢复执行：switch_back 支持显式 resume，无活动 Run 且 Blocked 时回到 Ready；全量回归 315/315。


- 迁移演练：真实用户数据副本 v1→v2→回滚成功，项目3/Task4/Usage3 保持；正式数据未迁移。


- 2.0.0-rc1 Windows MSI 构建成功（225,775,856 bytes，SHA-256 176a6bfd...，NotSigned；仅提取验证，未安装覆盖 1.0.8）。


- 2.0.0-rc1 全量回归 315/315；RC1 发布说明已写入 docs，仍非最终交付。


- 并发预算预留：执行前预留费用/调用、preflight 计入、结束释放；兼容 fake budget；完整回归 316/316。


- 2.0.0-rc2 MSI：SHA-256 900ede2b...，全量回归 316/316，解包版本 2.0.0；未安装覆盖，未迁移正式数据。


- AI 聊天摘要：POST summary 使用负责人真实模型、预算/Usage、消息落库；运行预览只有真实 running 节点脉冲动画；完整回归 316/316。


- RC3 解包验收通过；候选交付报告 docs/MULTI_AI_STUDIO_2_0_DELIVERY_REPORT.md。


- 修复升级覆盖：/api/health 增加 supervisorProtocol=2；desktop 启动识别旧 1.0.8 Supervisor，停止后重启，避免 v1 覆盖 v2。


- 最终验收：2.0.0 RC4 安装运行；正式数据 v2 4/6/3；1.0.8 回滚启动成功；真实 DeepSeek/OpenAI 验证 200；完整回归 316/316。

