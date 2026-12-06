# Multi 3.0 发布门测试范围（A 方案）

日期：2026-12-06  
决策：稳定发布优先。冻结新功能；legacy 宿主执行测试不删除，但移出正式发布门并标记历史。

## 正式发布门

命令：

```text
npm run test:release
```

范围：

```text
dist/tests/multi3/**/*.test.js          81 个（全部）
orchestration-service.test.js           安全拒绝回归
plan-validator.test.js                  确定性规划回归
jobkeeper.test.js                       安全拒绝 + JobKeeper 真实进程
worker-api-nodes.test.js                执行节点 API
worker-codex-failure.test.js            Codex 失败产物
worker-node-agent.test.js               节点认证/生命周期
worker-dispatch-authorization.test.js   授权/审批绑定
worker-copy-only.test.js                只复制节点
worker-snapshot-transfer.test.js        快照传输
worker-task-journal.test.js             任务日志/重放
worker-control-lifecycle.test.js        控制端生命周期
ui05-settings.test.js                   UI 设置/Agent 选择
terminal-execution-boundary.test.js     终端执行边界拒绝
terminal-http-boundary.test.js          终端 HTTP 边界
execution-node-registry.test.js         执行节点注册
artifact-preview.test.js                产物预览
```

结果写入：

```text
docs/RELEASE_TEST_RESULTS.json
```

## 移出发布门的 legacy 套件

完整 `npm test` 仍可运行，但当前 401/433；32 个失败属于 legacy 宿主进程/ConPTY/Visual/Orchestrator 测试：

```text
Codex CLI protocol harness
SuspendedLauncher supervised 进程
ConPTY Host
Visual SSE / 窗口管理
真实 Orchestrator / Worker 多进程
终端审批/进程恢复
```

失败日志：

```text
D:\Multi3-takeover-706bd7d\worker-full7.log
```

处理原则：

```text
不删除测试
不改断言伪造通过
不恢复宿主任意执行
后续用 Worker 隔离执行器迁移后重新纳入发布门
```

## 当前发布边界

```text
可以：本地安装/启动/核心 Multi3 流程/Worker 回传/UI 节点与产物
不能：宣称完整 legacy 回归通过
不能：正式发布 MSI
不能：合并 main
```

正式 2.2.85、正式数据库、用户 WIP 均未修改。
