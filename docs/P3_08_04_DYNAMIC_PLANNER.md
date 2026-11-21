# P3-08-04 动态规划与调度

## 已有

- DynamicPlanner 扫描工程、语言、测试命令；
- Qwen Commander 生成任务 DAG；
- `fileClaims` 冲突检测；
- 任务 provider / providerLocked；
- ExecutionRouter 按能力/在线/额度/成本/历史选择；
- Scheduler DAG/并发；
- BudgetManager preflight。

## 本阶段验证

P3-07 真实双模型并行：

- Qwen Commander 拆出两个模块；
- Qwen 分配 `src/slug.js` 给 DeepSeek、`src/math.js` 给 Qwen；
- providerLocked 防止 Router 覆盖；
- 两任务并行 233ms；
- 独立 worktree/分支；
- 文件无冲突。

## 未完成

- 前端/后端/数据库/文档任务的专门分类提示；
- 基于历史成功率的在线学习；
- 预算不足时自动跳过任务；
- Codex 参与真实选择（Blocked）。
