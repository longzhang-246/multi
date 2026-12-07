# P3-02 执行模型调度基础

## 1. 实现

`src/core/execution-router.ts`：

- `ExecutorProfile` 描述执行模型能力；
- `ExecutionRouter` 依据：
  - 在线/认证；
  - 额度；
  - 语言匹配；
  - 复杂度；
  - 成本层级；
  - 历史成功率；
  - preferred / requireDifferentFrom；
  - 选择执行模型。
- 不把 DeepSeek/Codex 角色写死在固定分支；
- 总指挥固定为 GPT（见 P3-01）。

## 2. 支持场景

- DeepSeek 单独执行；
- Codex 单独执行；
- 并行不同模块（由 DAG/Scheduler 执行）；
- DeepSeek 开发、Codex 审查（路由 + reviewer provider）；
- Codex 开发、DeepSeek 审查；
- 额度耗尽模型被排除；
- 全部不可用 → 抛错，不伪造接手。

## 3. 当前边界

- Router 是基础组件，尚未强制接管现有 Orchestrator 的每个任务分配；
- GPT assignments 还没有在无 GPT Key 的情况下真实运行；
- Codex 额度仍需实测；
- 现有 P2-13 真实闭环使用 DeepSeek 执行 Agent，没有冒充 GPT 指挥。

真实三方调度验收 Blocked，直到 GPT Key 和 Codex 额度可用。
