# T06 AI 成员与群聊机制专项验证

日期：2026-12-02  
结论：**@ 派发、禁静默换人、考试/权限通过；Handoff 完整链未实现**

## 代码

```text
src/core/multi3/agents.ts
src/core/multi3/exam.ts
src/core/multi3/chat.ts
src/core/multi3/approval_exam.ts 测试
```

## 数据库

```text
agents
project_agents
agent_exams
conversations
chat_messages
chat_dispatches
```

## 测试

```text
node dist/tests/multi3/agents.test.js         PASS
node dist/tests/multi3/chat.test.js           PASS
node dist/tests/multi3/approval_exam.test.js  PASS
```

日志：`logs/multi3/agents.test.log`、`chat.test.log`、`approval_exam.test.log`。

## 已验证

- Agent 有独立身份、角色、考试状态、权限。
- 未通过考试的 Agent 不能执行任务/审查。
- 没有 `review.execute` 的 Agent 不能审查。
- 显式 @ 名单，支持多成员分别派发。
- 未 @ 的 C 不创建 dispatch。
- requestId 幂等，重复消息不重复派发。
- 被 @ 的 A/B 各自回复；C 不能代替 B 回复（`SILENT_FALLBACK_FORBIDDEN`）。
- 聊天只创建消息/dispatch，不创建 Plan/任务。
- 换大脑不改变这些服务规则；规则由表和代码控制。

## 未完成/未验证

1. `Handoff` 完整链未实现：没有 3.0 handoff 表/审批/原子消费。
2. 真实群聊 UI 未接 `/api/v3`。
3. 真实 AI 回复未测，只有服务层内容字符串。
4. 任务与消息的强关联字段未做（消息未绑定 planTaskId）。
5. “换大脑后规则一致”只验证服务边界，没有真实模型替换 E2E。

## 重点问题回答

**没有开发资格能否获得任务？**

不能；分配前检查考试和项目成员，测试通过。

**A 失败后 C 会不会自动接管？**

3.0 chat 不允许：actualAgentId 必须等于 requestedAgentId，测试通过。  
HANDOFF 正式替代路径尚未实现，标记 PARTIAL。

**后续聊天会不会改冻结需求？**

chat 服务不改需求；需求变更必须 change request + BOSS 审批。
