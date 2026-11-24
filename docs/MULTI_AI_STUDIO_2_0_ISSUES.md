# Multi-AI Studio 2.0 问题清单

| 编号 | 模块 | 等级 | 问题 | 状态 |
| --- | --- | --- | --- | --- |
| V2-001 | Provider/Model | P1 | 当前 Provider/Model 仍以固定 ProviderKind 为运行时身份，动态实例需要兼容层 | 处理中 |
| V2-002 | 团队/项目 | P1 | 当前 Project 无 teamId/leadAgentId；AppSettings 无 teams | 处理中 |
| V2-003 | 聊天 | P1 | 无 Conversation/AgentMessage/聊天 API | 待实现 |
| V2-004 | 预览 | P1 | 只有单 Run 画布/单 Agent 终端，无项目级全屏预览 | 待实现 |
| V2-005 | Git/进度 | P1 | worktree 路径/分支命名与 2.0 不一致，Task 无 progress | 待实现 |
| V2-006 | 接管 | P1 | 只有 Provider 级 fallback，无角色主备链/全不可用暂停 | 待实现 |
| V2-007 | 预算 | P1 | 无项目/Provider/Agent 强制预算 | 待实现 |
| V2-008 | 迁移 | P0 | state/settings schema 1，无正式迁移器 | 待实现；迁移正式数据需用户确认 |

## 约束

- 不修改安装目录。
- 不删除历史 Usage/Run/Task/审批。
- 不真实付费调用。
- 不自动迁移正式用户数据。
