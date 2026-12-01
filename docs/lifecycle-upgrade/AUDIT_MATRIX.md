# Multi-AI Studio 全生命周期机制升级：首轮审计矩阵

日期：2026-12-01
任务书：`E:\SCADA平台\上位机平台\Multi_Engineering_Upgrade.md`
工作分支：`feature/lifecycle-upgrade-v1`
基线源码：`2.2.73`，HEAD `5c7094f`
安装版：`2.2.73`

## 1. 版本与仓库核实

| 项 | 证据 |
|---|---|
| 源码仓库 | `E:\codex\Multi-AI-Studio-recovery` |
| 分支 | `feature/lifecycle-upgrade-v1` |
| 基线 HEAD | `5c7094f` |
| 源码版本 | `2.2.73` |
| 已安装版本 | `2.2.73` |
| 基线安装包 | `E:\codex\multi-1.0-release\dist-ui-002-293\Multi-AI-Studio-2.2.73-win-x64.msi` |
| 正式数据 | `C:\Users\user\AppData\Roaming\Multi-AI Studio\studio\data`，未覆盖 |

结论：源码、安装包、安装版版本一致。历史恢复仓库没有被当作唯一最新版；以当前 `2.2.73` 为审计基线。

## 2. 真实失败复现

### 案例 A：孙悟空时钟被交付成温度转换器

- 项目：`prj_9ac0652145594bf4`（司马懿）
- 目标：`@大脑 我要做一个孙悟空样式的时钟`
- 计划任务：HTML结构、JavaScript时间显示、异常处理、集成验收
- 实际交付：`孙悟空温度转换器`
- 首个错误点：Worker 的 `ruleContext` 被注入其他项目的温度失败经验。
- 传播链：旧经验 → Worker Prompt → 生成温度页面 → 旧验收只检查文件/测试存在 → 错误交付。
- 已修复：经验业务内容剥离、需求指纹、时钟领域门禁。

### 案例 B：Modbus Poll 被交付成 Multi-AI Dev Console

- 项目：`prj_92a0ee0f59454fab`（Modbus基准-单Agent）
- 冻结需求：Modbus Poll 客户端调试工具
- 实际 UI：`<title>Multi-AI Dev Console</title>` 的通用任务控制台
- 首个错误点：Provider 系统提示固定为“你是 Multi-AI Dev Console 的 Worker Agent”，且 Provider Prompt 只发送 `title + description`，没有发送 `task.requirement`。
- 传播链：系统身份锚点 + 模糊 UI 任务描述 → 生成开发控制台 → 计划 requirements 为空、需求指纹核心功能为空 → 最终审查没有 Modbus 领域断言 → 错误交付。
- 已修复：四个 Provider 中立身份、强制注入冻结需求、计划 R1/R2 兜底、Modbus/CRC/控制台模板门禁。

## 3. 20 项底层机制审计

状态：VERIFIED=已有真实实现和测试；PARTIAL=有实现但缺关键闭环；NOT_STARTED=尚缺。

| 机制 | 状态 | 现有实现/证据 | 缺口与首轮动作 |
|---|---|---|---|
| 需求冻结 | PARTIAL | 新增 `RequirementBaseline`，每次 Run 冻结 goal/requirements/hash/version | 尚无 BOSS 独立确认界面与变更审批流 |
| 需求追踪 | PARTIAL | 任务描述携带需求；新增交付门禁检查 R1…Rn | 尚未形成 需求→设计→任务→代码→测试→验收 全链 ID |
| 设计完整性 | PARTIAL | 设计门禁 + `POST /api/lifecycle/:projectId/design` 可提交 L3 设计节；单测验证提交后放行 | 尚无 BOSS 设计编辑 UI；变更审批仍缺 |
| 技术可行性 | VERIFIED | Provider health、budget preflight、plan validator | 保持 |
| AI考试 | VERIFIED | `ai-exam`、exam tests、Agent lifecycle | 保持 |
| 岗位权限 | VERIFIED | `agent-permissions`、越权测试 | 保持 |
| 人员任命 | PARTIAL | 任务绑定 AgentProfile/teamSnapshot | 缺少独立审查人字段 |
| 任务拆分 | PARTIAL | Planner + 文件声明 + 验收命令；新增 TaskContract（输入/输出/禁止/接口/证据）并进入 Worker Prompt | 缺独立审查人字段；契约 UI 未展示 |
| 依赖管理 | VERIFIED | Scheduler 依赖、循环检测、测试 | 保持 |
| 通讯管理 | PARTIAL | 群消息/Handoff | 消息未强制绑定基线版本，群聊不能写权威状态尚未程序化 |
| 上下文管理 | VERIFIED | `context-manager`、65/70/75 阈值测试 | 保持 |
| 代码隔离 | VERIFIED | Git worktree、workspace manager | 保持 |
| 接口契约 | NOT_STARTED | 无版本化契约数据模型 | 后续批次 |
| 变更审批 | PARTIAL | 新增 change request + BOSS approve/reject API；批准才生成新基线，拒绝不改基线 | 缺审批 UI 与影响范围/回归范围字段 |
| 进度监督 | VERIFIED | heartbeat/watchdog/SSE/run 状态 | 保持 |
| 自动续接 | VERIFIED | handoff coordinator、上下文续接测试 | 保持 |
| 缺陷闭环 | VERIFIED | engineering defects/rule hits | 保持 |
| 回归测试 | PARTIAL | 单元/集成脚本齐全 | 全量 `npm test` 仍有一个恢复场景失败，待修 |
| 独立验收 | PARTIAL | Final Review + 需求覆盖门禁 | 2.2.72 快速最终审查会跳过独立 AI；需默认关闭或限制 L1 |
| 版本恢复 | PARTIAL | installer/backup/rollback 脚本 | 缺正式回滚演练证据 |

## 4. 16 阶段覆盖

已具备实质控制的阶段：需求分析（部分）、需求冻结（新增）、工程设计（新增门禁）、工程计划、实施准入、模块开发、模块测试、集成、全系统测试（部分）、正式交付验收（新增门禁）、发布（部分）、维护（部分）。

尚未形成完整闭环：产品设计/原型、技术可行性正式记录、系统架构/详细设计 L3 资料、变更审批、接口版本契约、发布回滚演练。

## 5. 首轮新增代码

- `src/core/lifecycle.ts`：复杂度分级、需求基线冻结、设计完整性评估、交付评估、文件持久化。
- `src/core/orchestrator.ts`：Run 开始冻结基线；materialize 后设计门禁；交付前需求追踪门禁。
- `src/core/providers/*`：Worker 中立身份；冻结需求进入 DeepSeek/Qwen/Codex/OpenAI Prompt。
- `src/core/planner.ts`：需求为空时生成 R1/R2，避免空指纹。
- `src/core/requirement-scope.ts`：Modbus/CRC/控制台模板领域门禁。
- `tests/lifecycle.test.ts`：5 个门禁单元测试。

## 6. 首轮测试证据

```text
npm run build
结果：exit 0

node --test dist/tests/lifecycle.test.js
结果：5/5 PASS

node scripts/p0-scope-regression.cjs
结果：6/6 PASS
```

全量回归：尚未通过。已修复两个真实问题：恢复测试的脏工作区夹具、集成认领键只绑定 plan 导致恢复指纹冲突（现绑定任务指纹）。已修复重启恢复缺陷：`integrate()` 使用 `createTask()` 返回的实际任务对象，并把任务指纹加入 integration inputHash，避免去重返回旧任务后仍用新 ID 更新。`orchestration-service.test.js` 已通过。\n\n当前剩余失败：`plan-validator.test.js` 的 empty/skipped。Run 已正确返回 ok=false、验收测试 passed=false；已加入失败 Run 产物清理，但调试证明清理执行时 `index.html` 尚不存在，文件是在 Run 返回后由异步路径写入项目根目录。下一轮必须定位该异步写入者。已确认清理执行时文件不存在，Run 返回后 0–1 秒内出现；疑点：未 await 的后台 Fixer/续接任务、Scheduler 退出竞态、或测试 Provider 写入与报告返回的顺序竞态。禁止只靠延迟清理掩盖。已尝试 120ms/1500ms 静默等待，失败用例仍出现文件，说明不是简单延迟竞态；后台写入发生在 Run 报告返回之后且不受清理等待控制。

## 7. 当前明确阻塞

1. L3+ 可提交设计资料，但还没有产品化设计编辑 UI 和审批闭环。
2. 需求 ID→设计 ID→任务 ID→代码→测试→验收的双向追踪尚未完整落库。
3. 接口契约、变更审批、消息绑定基线尚未实现。
4. 全量回归与真实 L2/L3 端到端验收尚未完成。
5. 快速最终审查路径与任务书“独立验收”原则冲突，需关闭默认使用。

未宣布升级完成。

## 8. 全量回归基线对照

在独立 worktree `5c7094f` 上运行同一批测试，结果：

| 测试 | 基线结果 |
|---|---|
| ui05-final-closure | 2 pass / 5 fail |
| final-closure | 1 pass / 4 fail |
| handoff-coordinator | 1 pass / 4 fail |

结论：这些失败在升级前基线即存在，不是本轮生命周期门禁或恢复修复引入的回归；但按照任务书“全量回归通过”要求，仍不能宣布完成。当前明确的既有缺陷需单列修复，不得混入新机制验收。

本轮已修复并验证：
- plan-validator: 13/13 PASS
- lifecycle: 5/5 PASS
- orchestration-service: 1/1 PASS
- engineering-rules + API: 9/9 PASS
- 失败 Run 不再 promote 产物。

## 9. 真实项目验收

- L2 工具箱：真实 Provider 完成，交付门禁最初发现缺少验收记录；修复后干净新项目最终 PASS（Project prj_917969505a8f4649，Run orun_6e44b06d01984a7e）。
- L3 库存：真实 Provider 完成，设计资料 7 节提交，设计/交付门禁 PASS（Project prj_73382c6dee304a69，Run orun_af0fba6687c54af1）。
- 两个项目均在复制数据、独立测试服务中运行，未覆盖正式安装。
- 既有基线测试失败仍需修复；全量回归未通过，不宣布升级完成。
