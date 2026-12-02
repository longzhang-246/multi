# P0-02 Agent 权限门禁报告

日期：2026-12-02  
状态：**TESTED（执行入口），注册入口仍未完全可信**

## 修改

`src/core/multi3/tasks.ts`

claim 校验：

- Agent 存在
- `agents.exam_status = PASSED`
- 若存在 `agent_profiles`，档案必须 PASSED
- 权限取档案优先，否则取 agents.permissions_json
- 必须有 `task.execute`
- 必须是项目成员 `project_agents`

complete 再次校验：

- 运行期间撤销 `task.execute`
- 档案变为非 PASSED
- Agent 被删除/未通过

都会 `OWNER_PERMISSION_REVOKED`。

## 测试

`tests/multi3/p0-gates.test.ts` PASS：

```text
PASSED 但无 task.execute → DENIED
ACTIVE Plan + task.execute → ALLOWED
运行中撤销权限 → complete DENIED
agent_profiles 只有 review.execute → claim DENIED
```

`tests/multi3/agent-profiles.test.ts` PASS：

```text
developer 90 分可 developer 岗位
reviewer 95 但 developer 50 → CAPABILITY_NOT_QUALIFIED
分项权限正确
历史版本 2 条
```

## 仍未修复

- `AgentRegistry.register()` 仍允许调用方直接传 `examStatus: 'PASSED'` 和自定义 permissions；没有可信考试服务签发。
- 现有测试大量依赖该注册入口，本轮未改，避免一次破坏全部链路。
- 模型版本变化后的强制重考未接入 claim 校验。
- 审查/测试任务权限只做了 `task.execute` 门禁，没有按任务类型拆分 `review.execute`/`test.execute`。

## 结论

```text
执行入口：TESTED
注册/考试签发：未完成
P0-02：TESTED（部分），不能宣称权限体系全部完成
```
