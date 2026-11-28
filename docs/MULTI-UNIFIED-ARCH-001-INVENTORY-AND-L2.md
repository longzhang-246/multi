# Multi-AI Studio 统一架构现状对照与 L2 实施报告

- 任务：MULTI-UNIFIED-ARCH-001
- 实际仓库：`E:\codex\Multi-AI-Studio-recovery`
- 实际分支：`feature/q003-r3-review-evidence`
- 实际基线 HEAD：`25162f7`
- 检查时间：2026-11-29
- 性质：现有系统升级，不重建；本阶段只实施 L2，其他系统只做只读盘点

## 一、执行前真实状态

```text
分支：feature/q003-r3-review-evidence
基线：25162f7
工作区：clean
L1 Evidence Collector：已存在
L2 Evidence Resolver：本阶段新增
L3～L5：未完成
```

## 二、六大系统现状对照

| 系统 | 已有 | 缺失/不足 | 重复/冲突风险 | 本阶段处理 |
|---|---|---|---|---|
| A 统一质量审查 | L1 Collector、L2 Resolver、现有 Review Schema/Consensus/GPT Reviewer | L3 AI 只能引用 Evidence ID 的协议未接入；L4 Prompt 编码问题；L5 未接 Resolver | `independent-review.ts` 与新 Resolver 必须分层，不能复制门禁 | 只新增 L2 |
| B AI能力考核 | AgentProfile.capabilities、AgentTest、生命周期 DRAFT/READY/ENABLED | 无八能力考试引擎、成绩档案、历史、复考 | 不能另建 Agent 注册表，必须复用 SettingsCenter AgentProfile | 只盘点 |
| C 组织岗位 | Team/TeamMember/projectRole、lead、assignment、权限 caps | 无固定 BOSS/总指挥岗位模型、能力匹配、唯一负责人校验 | 不能另建团队系统；应扩展现有 Team/Agent | 只盘点 |
| D BOSS审批 | ApprovalService 危险操作审批；EngineeringRules 审批；ManualPlan 审批 | 无开发授权单、12 状态、范围/预算/需求版本/回滚字段 | 不能另造第三套审批；应复用 ApprovalService/StateStore | 只盘点 |
| E 实时预览 | Visual 终端/Pane/Session/Window、SSE；桌面窗口 | 无 Web/Electron/图片/PPT/Excel 成品预览、运行状态机、版本回退 | `/api/planner/preview` 是计划预览，不是成品预览，不能混淆 | 只盘点 |
| F 统一工程数据 | StateStore、Task/Run/Project、项目日志、会话日志、Usage、Approval、Review | 缺能力档案/授权/Evidence/Preview 的统一引用 | 现有 Task/Run 状态机必须复用，禁止新状态机 | 只加 Evidence 数据链路 |

## 三、已有功能清单（不得重复开发）

### 质量审查

```text
src/core/review-evidence-collector.ts    L1 证据采集
src/core/review-evidence-types.ts        证据类型
src/core/independent-review.ts           现有 12 项审查协议/门禁
src/core/review-schema.ts                Review findings schema
src/core/review-consensus.ts             多审查一致性
src/core/gpt-reviewer.ts                 GPT Reviewer
src/core/review.ts                       审查/测试门禁
scripts/q003-r1-review-benchmark.js      Q003 基准
```

结论：不重写 Review Schema/Consensus/GPT Reviewer；L3/L5 只在现有模块上增加 Evidence ID 引用和 Resolver 校验。

### Agent/组织

```text
src/core/settings-center.ts    AgentProfile、capabilities、AgentTest、生命周期
src/core/types.ts              Agent、Team、TeamMember、Task、Approval
src/core/agent-permissions.ts  角色权限 caps
src/server.ts                  team/project/agent selection and routes
```

结论：能力考试必须写回 AgentProfile/AgentTest 的扩展档案，不新建 Agent 注册表。

### 审批

```text
src/core/approvals.ts          通用危险操作审批
src/core/manual-plans.ts       计划审批
src/core/engineering-rules.ts  规则审批
```

结论：BOSS 开发授权中心应复用 `ApprovalService` 和 `StateStore`，新增授权单实体/状态机，不另造审批存储。

### 预览

```text
src/core/visual/*              终端会话/窗口/输入租约
src/server.ts                   /api/planner/preview（计划预览）
desktop/*                      Electron 窗口
```

结论：现有只是终端/计划预览，不是成品预览；Live Preview 必须新增真实构建/启动/状态机/隔离工作区。

### 工程数据

```text
src/core/store.ts              StateStore / events / approvals / tasks
src/core/project-log.ts        项目日志
src/core/project-session-log.ts 项目会话
src/core/state-machine.ts      任务状态转换
```

结论：不得建立第二套任务状态机和事件系统；新增能力档案/授权/Evidence/Preview 只能关联现有 ID。

## 四、L2 新增实现

新增：

```text
src/core/review-evidence-resolver.ts
tests/review-evidence-resolver.test.ts
```

L2 验证：

- Evidence ID 重算与真实性；
- task_id/repository_id/review_id 匹配；
- 当前 Git HEAD 与 packet/record/expected HEAD 一致；
- 仓库根路径一致；
- 文件属于 changedFiles/testFiles；
- 路径不能绝对路径、逃逸仓库或通过 symlink 逃逸；
- 行号范围真实；
- 代码切片 SHA-256、整文件 SHA-256 一致；
- 测试文件真实且哈希一致；
- test case 名称出现在测试文件对应行；
- test output 与 packet 退出码/输出一致；
- git diff/status/acceptance/build 证据与 packet 一致；
- 证据过期（maxAgeMs）；
- 跨仓库、跨任务、跨 review 引用拒绝；
- 同一 evidence ID 重复拒绝；
- 文件在采集后修改则失效；
- HEAD 变化则旧证据失效。

## 五、L1 小扩展

为满足 L2 的“测试名称真实性”，Collector 增加：

```text
kind = test_case
testName
startLine/endLine
sha256(testName)
```

测试文件解析支持 `test('...')` 和 `it('...')`。

## 六、测试结果

Resolver 定向测试：

```text
8/8 通过
```

Collector 定向测试：

```text
5/5 通过
```

覆盖伪造 Evidence ID、错误行号、文件修改、HEAD 变化、跨仓库/任务/review、错误测试名称、错误测试结果、过期证据。

全量回归：

```text
392/392 通过
```

构建：

```text
tsc -p tsconfig.json：通过
```

## 七、已知限制

1. L2 验证的是“采集时的证据快照”，不会重新执行测试；测试实际执行权威是 L1 Collector。后续可由 L5 复核执行。
2. 当前没有密码学签名；能防内容篡改，但不能防拥有仓库写权限的恶意调用者重新生成整包证据。后续需签名/受控写入。
3. test_case 解析目前覆盖 JS/TS `test/it`，不覆盖所有测试框架。
4. L2 尚未接入 L3 AI 协议和 L5 最终门禁；本阶段只提供可调用 API。
5. 只采集 changed/test 文件切片；未变更但相关的基线文件暂不能作为 codeEvidence，后续可扩展。
6. Live Preview、能力考核、BOSS 授权、组织岗位尚未实施。

## 八、下一阶段

```text
L3：
  - AI 只引用 evidenceId
  - PASS 必须由 Resolver 验证
  - FAIL 必须有可验证 evidenceId
  - N/A 必须有程序适用性依据
L4：
  - 修复 GPT 对抗 Prompt 编码
  - 双 AI 交叉复核
L5：
  - 程序化门禁读取 Resolver 结果
```

上述阶段不得覆盖 Qwen 失败状态，也不得因 GPT 批准绕过门禁。
