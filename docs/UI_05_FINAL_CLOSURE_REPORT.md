# UI-05 人工协作最终收尾报告

验收日期 2026-11-23（北京时间）

| 项目 | 结果 |
| --- | --- |
| UI-05-P2-03 FINAL | DONE |
| UI-05 | DONE |
| 交付标准 | 通过约定的 Scripted 真实执行和 Electron 验收 |
| 开发提交 | `81343fd2193b7dc05dd3d3da0d5e62242b70e58e` |
| 分支 | `feature/ui-v1.5-manual-final-closure` |
| 工作树 | `E:\codex\Multi-AI-Studio-ui05-manual-final` |
| 核验基线 | `feature/ui-v1.5-manual-execution-close` @ `31f7d43cdc2752360e96ea85d95021ab5b9360ed`，原工作区 CLEAN |
| main 指针 | `db227ca37f58c4f789533f23623c0d2caeeba082` |
| 付费模型调用 | 0 |

## 开发结果

- 人工协作计划支持为每项任务指定 Agent。按任务保留选定的角色、Provider、Model 和权限快照。Worker 记录实际 AgentProfileId、运行时 Agent ID、Worker ID、PID 和时间戳。配置失效或权限不足时拦截执行。人工计划的已指定路由锁定，自动模式继续使用原有路由及权限逻辑。
- Scheduler 根据依赖和并发上限启动任务。任务失败或取消时，依赖它的下游不会获得 Worker。重复执行请求返回同一 Run。
- Run 暂停停止派发，并等 Worker 在安全边界确认及写入检查点。单任务可单独控制。恢复沿用原 Run 和仍在运行的 Worker。取消保留 Worker、任务和执行尝试记录。
- 已批准的计划可另存新版本，实质变化的任务回到待审批。运行中的计划先暂停，再修改尚未启动的任务。已完成任务保留原记录。新增的 Review 修复也需单独审批后才能启动 Worker。
- 服务强制终止后，可在相同 dataDir 核对原运行、已批准计划及检查点，续接未完成工作。恢复前检查旧进程已退出及 Git 工作树状态。
- 人工协作页显示当前项目、阶段、任务和 Agent、实时进度、后续任务及控制。高级详情可折叠，并可读取真实 Git Diff、Worker 日志、标识及用量费用。保留现有半透明侧栏和主题。

## 综合验收

以下运行采用隔离项目和 Scripted Provider。测试通过真实 HTTP、Scheduler、Worker 子进程、Git 工作树与本地验收命令完成。

| 场景 | 结果与证据 |
| --- | --- |
| 四个 Agent 完成一个项目 | PASS。Frontend、Backend、Reviewer、Tester 分别进入真实 Worker，记录匹配选定配置。见 `dag-and-approvals.json` |
| A/B 并行与 C/D/E 顺序 | PASS。最大调度并发 2，A/B PID 分别为 39632、23912，运行窗口重叠。C 在 A/B 都结束后启动，D、E 依次启动 |
| 分支失败阻断下游 | PASS。A 验收失败，C/D/E 被阻断，三个下游任务的 Worker 数为 0。见 `dag-failed.json` |
| Reviewer 拒绝、Fixer、二次 Review、Integrator | PASS。独立 ReviewGate 拒绝测试夹具中的问题，Fixer 待审批时 Worker 数为 0，批准后完成修复并重新通过 Review 和集成。见 `review-fixer-integrator.json` |
| Run 暂停、恢复、取消 | PASS。真实 Worker 暂停确认及 Git HEAD 检查点可查，恢复保留 Worker ID，取消后记录为已取消。见 `run-task-controls.json` |
| 单任务暂停、恢复、取消 | PASS。只暂停 A 时 B 继续运行，A 恢复沿用原 Worker，B 取消后保留对应 Task、Worker 和执行尝试。见 `run-task-controls.json` |
| 修改计划后重新审批 | PASS。v1 → v2，未变化任务保留审批，变更任务重新批准。运行中先暂停再修改，未重新批准时恢复请求返回 409。见 `dag-and-approvals.json`、`restart.json` |
| 服务强制重启 | PASS。服务 PID 40576 → 39020，仍为 `orun_e52a9c6c6589456a`。恢复后 v2 完成，已完成的 A 只有原 Worker，B 的中断尝试保留，C 沿用 Task ID。Budget 配置与恢复前账本一致，保留 17 个已记账 Token。Scripted 无付费金额。见 `restart.json` |
| 重复请求及并发调度 | PASS。五个并行执行请求得到 1 个 202、4 个幂等 200、同一个 Run ID。成功 DAG 的五项计划任务各有一个 Worker |
| 自动模式和既有门禁 | PASS。全量回归 279/279，覆盖原有自动工作流、ReviewGate、Fixer、独立 Integrator 权限、Fallback、预算阻断、65/70/75、账本、工程规则与 Provider 路由 |

Agent 负向验收还覆盖了未启用且未测试的配置，以及通过配置测试但缺少任务权限的 Agent。两类请求均在创建 Run 前被拒绝。见 `agent-permission-denials.json`。

## Electron 与命令验收

| 验收项 | 结果 |
| --- | --- |
| `npm run build` | PASS，退出码 0 |
| `npm test` | PASS，279/279 |
| `npm run ui05:test` | PASS，退出码 0。最终复核使用可选证据目录参数 |
| Electron 33.4.11 人工协作 | PASS。批准计划、逐项审批、执行、暂停、恢复、完成、展开高级详情、打开真实 Git Diff 和 Worker 日志 |
| 浅色和深色 | PASS，各验证 1280×800、1440×900、1920×1080，六组 Electron 渲染区域均无横向溢出 |

Electron 通过真实鼠标输入事件完成上述操作。专用验收窗口加载项目 Dashboard 和隔离 Scripted 服务，以指定的 Electron 渲染区域记录尺寸及截图。最初和设置验收同时打开窗口时，人工协作窗口在后台停止自动刷新，终态等待超时。独立复跑通过。

## 已知范围与限制

- 运行中修订适用于尚未启动的已有任务。任务的增删、角色、依赖和文件范围在执行前编辑。
- 服务强制重启后，自动续接要求能核对原 Worker 已退出、检查点 Git HEAD 一致且工作树干净。存在未提交改动或现场无法确认时，保留记录并阻断自动续接。
- Scripted 验证了预算配置及账本的持久化，费用为零。真实付费模型接入及非零账单属于本次 Scripted 验收范围之外。

完整日志、状态快照和截图位于 `docs/evidence/ui-05-final-closure/`。代码与验收证据分别提交。本次任务在 UI-05 整体验收后结束。
