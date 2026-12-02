# 确定性 Plan 生成器（无 AI Provider 时的降级）

日期：2026-12-02  
状态：**TESTED；明确不是 AI 模型输出**

## 代码

- `src/core/multi3/brain-planner.ts`
- `brain_proposals` 表

## 输入

冻结的需求版本 `content_json`，至少包含 goal/title/summary。

## 输出

```text
implement（developer）
test（tester，依赖 implement）
review（reviewer，依赖 test）
```

写入：

- plan_versions PROPOSED
- plan_tasks
- task_dependencies
- expected_artifacts
- brain_proposals(engine=DETERMINISTIC_RULE_ENGINE)

不创建 BOSS 审批，不激活 Plan。

## 测试

```text
3 tasks
2 dependencies
brain_proposals=1
plan_approvals=0
plan_versions=PROPOSED
```

## 边界

这是规则引擎，不是 AI。真实 AI 需求理解/分工在无付费授权时标记 BLOCKED；不能把本结果冒充 GPT/模型生成。

## 测试结果

Multi3 54/54，旧回归 437/437。
