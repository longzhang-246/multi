# UI-02 最终交互验收

- 分支 `feature/ui-v1.2-project-task-management`
- 基线 `38ea8de`，验收前工作区 CLEAN
- 交付 HEAD 为包含本报告的提交。最终工作区检查见交付消息。

## 测试隔离

Electron 33.4.11 连接独立 Node 服务，每组场景使用独立的临时 StateStore、Git 项目、工作树和 Electron 用户数据目录。服务采用 Scripted-only 模式，跳过真实 Provider 健康探测。开发和修复通过实际 Worker 进程运行。四种真实 Provider 的探测请求均返回 HTTP 403，阻断记录保存在事件日志。本批未调用付费 Provider。

## 人工审批

通过现有工程规则触发高风险审批。Electron 从首页创建任务，在「等待处理」看到「等待审批」，进入详情查看审批原因和风险等级。批准与拒绝各做一次快速双击，每条审批只发出一个请求。随后由验收驱动重复提交相反决定，两次均返回 404，原决定保留。

| 路径 | 后端 | 页面及执行 |
| --- | --- | --- |
| 批准 | `approved` | 显示「已批准」。待审批时未启动 Worker，批准后启动 1 个 Worker，任务和编排完成。 |
| 拒绝 | `denied` | 显示「已拒绝」与「受阻」。任务保持 Blocked，未启动 Worker。 |
| 刷新、重启 Electron | 决定及 Run ID 保留 | 刷新后重新读取状态。关闭 Electron 后，用同一隔离配置连接仍在运行的后端，新进程正确显示两条审批决定。 |

[等待审批列表](evidence/ui-02-final-check/approval-waiting-list.png) · [审批原因和风险](evidence/ui-02-final-check/approval-pending-risk.png) · [批准结果](evidence/ui-02-final-check/approval-approve-result.png) · [拒绝结果](evidence/ui-02-final-check/approval-deny-result.png)

[批准重启后](evidence/ui-02-final-check/approval-approve-after-restart.png) · [拒绝重启后](evidence/ui-02-final-check/approval-deny-after-restart.png) · [操作与审批记录](evidence/ui-02-final-check/approval-exercise.json) · [重启进程记录](evidence/ui-02-final-check/approval-reopen.json) · [后端事件](evidence/ui-02-final-check/approval-events.jsonl)

## 自动修复

开发 Worker 写入错误值 0，项目断言要求值 2，两条路径的首次测试都实际退出 1。ReviewGate 拒绝原始结果后，Fixer 在原工作树执行。Electron 刷新任务详情时均读到 Fixer 为 Running，七阶段时间线将「修复问题」显示为进行中。页面依据状态和事件更新。

| 路径 | Worker、Review 和测试 | 刷新后页面 |
| --- | --- | --- |
| 修复成功 | Fixer 写入 2，测试退出 0，二次 Review 通过，最终集成测试退出 0。 | 「修复后已完成」，集成验收通过。修复、测试及交付阶段均完成。 |
| 修复失败 | Fixer 写入 3，测试退出 1，编排停止交付。失败结果未获二次 Review 通过，集成没有启动。 | 「失败」，显示「验收失败 (exit 1)」和「未通过，交付已停止」。修复与测试阶段均未通过。 |

[成功场景修复中](evidence/ui-02-final-check/fix-pass-running.png) · [成功结果](evidence/ui-02-final-check/fix-pass-result.png) · [成功交互、RunId、TaskId 和 Diff](evidence/ui-02-final-check/fix-pass-exercise.json) · [成功后端事件](evidence/ui-02-final-check/fix-pass-events.jsonl)

[失败场景修复中](evidence/ui-02-final-check/fix-fail-running.png) · [失败结果](evidence/ui-02-final-check/fix-fail-result.png) · [失败交互、RunId、TaskId 和 Diff](evidence/ui-02-final-check/fix-fail-exercise.json) · [失败后端事件](evidence/ui-02-final-check/fix-fail-events.jsonl)

## 本批直接修复

- 任务管理页未关联工程规则审批。现用实际记录显示待审批状态、原因和风险，并复用既有决策接口。
- Worker 的失败测试证据未写入 Store，编排在创建 Fixer 前中止。现将真实测试结果关联到 Run，由已有 ReviewGate 处理，Fixer 复用原工作树。
- Worker 的失败返回丢失文件变更证据，导致工程规则误报 Fixer 没有修改文件。现保留 Worker 原始证据，修复失败停止交付，后续审查读取实际工作树。
- 时间线此前只读原任务测试。现关联 Fixer、Review 和测试记录。拒绝审批且未启动 Worker 时，页面不会显示已编写程序。

## 回归与结论

- `npm run build` 通过。
- `npm test` 245/245 通过。[测试汇总](evidence/ui-02-final-check/npm-test-summary.txt)
- 待审批与修复的 Electron 实测均通过，UI-02 状态 **DONE**。
