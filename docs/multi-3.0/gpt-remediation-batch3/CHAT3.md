# AI 群聊 3.0 交付

日期：2026-12-02  
页面：`dashboard/chat.html`  
API：`/api/v3/projects/:id/conversations`、`/messages`、`/dispatches`

## 已实现

- 创建项目群聊
- 发送消息
- 复选框 @ 成员
- 生成 dispatch_id
- 查看消息历史
- 查看 dispatch 列表和状态
- 成员模拟回复
- 不同项目群聊隔离

## 反向验证

`tests/multi3/chat-routes.test.ts` PASS：

```text
只 @ A/B → 生成 2 个 dispatch
C 没有 dispatch
C 尝试 complete A 的 dispatch → SILENT_FALLBACK_FORBIDDEN
A/B 回复后消息历史 3 条
项目 p2 群聊消息为 0
```

## 数据库真实变化

```text
conversations
chat_messages
chat_dispatches
```

消息 API 直接读 SQLite，不是前端假数据。

## Plan/Task 绑定

- 新增 `POST /api/v3/dispatches/:id/bind`。
- 校验 Plan Version ACTIVE、Task 属于同一项目、Task 负责人等于 requested Agent。
- `complete` 前再次检查绑定 Plan 仍 ACTIVE。
- `chat-routes.test` 验证绑定 taskId 落库。

## 未完成

- 真实 Provider 发言：未授权，未调用。
- 大脑自动理解需求/生成分工：未实现；页面只支持人工消息和 @派发。
- BOSS 确认分工后再派发的状态机：未实现。
- 聊天与 Plan/Task 的正式绑定：dispatch 目前只关联消息和 Agent，尚未绑定 planTaskId。
- 冻结需求保护：服务层聊天不改需求，但没有针对新群聊页的浏览器反向测试。
- 群聊截图：未新增。

## 测试

```text
Multi3：45/45 PASS
旧系统：436/436 PASS
```

## BOSS 正式派发

- POST /api/v3/projects/:id/plans/:planVersionId/dispatch。
- 仅 BOSS。
- 校验 Plan ACTIVE、项目一致、任务成员属于项目。
- 每个 Plan Task 生成一个 dispatch，绑定 plan_version_id/plan_task_id。
- 唯一索引 one_dispatch_per_plan_task 防止重复。
- 缺已绑定 dispatch 的重复调用返回 duplicate。

测试：chat-routes.test 通过；Multi3 53/53。
