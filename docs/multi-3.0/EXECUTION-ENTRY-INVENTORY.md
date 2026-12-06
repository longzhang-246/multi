# 执行入口登记（09 基础）

日期：2026-12-06  
HEAD：2c96b97 + 本测试

## 分类

| 类别 | 含义 |
|---|---|
| CONTROLLED_TOOL | 有界内部工具：git、DPAPI、UAC、JobKeeper、launcher、诊断、worker supervisor |
| ISOLATED_NODE | 只在执行节点副本中运行的路径：Codex fixture、observed agent |
| DENIED | 显式 fail-closed 或只做有界控制：runProcess、AutoRunner、Terminal、WorkBuddy、legacy Worker、agent-runtime 外部命令 |

## 当前登记

测试文件：`tests/execution-entry-inventory.test.ts`

它扫描 `src/**/*.ts` 中的 `spawn` / `spawnSync` / `execFile` / `execFileSync` / `runProcess` / `fork`，任何未登记文件直接失败。

当前登记文件：

- CONTROLLED_TOOL：git/DPAPI/launcher/JobKeeper/worker-supervisor/process-lock/diagnostics/workspace/planner/orchestrator/server 等
- ISOLATED_NODE：`worker/codex-fixture-runner.ts`、`worker/observed-agent.ts`
- DENIED：`core/exec.ts`、`core/multi3/auto-runner.ts`、`core/visual/terminal.ts`、`core/workbuddy-gateway.ts`、`worker/worker-main.ts`、`agent-runtime.ts` 宿主命令分支

## 仍然未完成

- 文件级登记不等于行为级证明；每个 CONTROLLED_TOOL 还需要命令白名单、超时、Job Object、输出上限测试。
- 通用 Windows 执行节点仍未实现，因此 ISOLATED_NODE 只有 fixture。
- 没有 CI 检查阻止新增 `child_process` 绕过 registry（当前只扫源码字符串）。
- 旧 AutoRunner/Codex Chat/WorkBuddy/Terminal 仍是拒绝，不是迁移后的隔离执行。

结论：09 的“入口清单/防漏登记”完成基础，**统一执行能力未完成**。

## 独立检查

```text
npm run check:execution
```

只跑入口登记 + 行为边界，不依赖完整发布门。CI 可直接调用。
