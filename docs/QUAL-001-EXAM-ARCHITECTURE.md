# QUAL-001：AI 统一能力考试系统 — 成员清点、架构与基础题库

- 日期：2026-11-29
- 基线：`0038e88`
- 性质：第一阶段；先完成成员清点、考试架构和基础题库
- 真实模型考试：**尚未开始**
- 正式职位任命：**尚未发生**，必须由 BOSS 确认

## 一、实际成员清点

数据来源：

```text
%APPDATA%\Multi-AI Studio\studio\data\settings.json
SettingsCenter.settings()
```

脱敏清单：

```text
docs/evidence/qual-001-ai-inventory.json
```

### 汇总

| 项目 | 数量 |
|---|---:|
| Provider | 7 |
| 启用 Provider | 7 |
| 模型执行单元 | 27 |
| 启用模型执行单元 | 27 |
| 禁用模型执行单元 | 0 |
| AgentProfile | 55 |
| 启用 Agent | 55 |
| 禁用 Agent | 0 |
| 未解析 Provider 引用 | 0 |
| 未解析模型引用 | 0 |
| 执行方式 | API、CLI |

Provider：

```text
DeepSeek                  API    3 models
OpenAI GPT                API    4 models
Qwen                      API    4 models
Codex CLI                 CLI   11 models
豆包                      API    1 model
WorkBuddy CLI             CLI    3 models
Kimi                      API    1 model
```

说明：

- 同一个 GPT 模型可能同时在 OpenAI API 和 Codex CLI 下出现，清单按 `providerId + modelRecordId + executionMode` 区分；
- 27 个模型执行单元是考试单元；
- 55 个 AgentProfile 是岗位实例，通过 `agentId` 关联执行单元；
- 当前没有禁用模型，但清单生成器保留禁用项，后续新增/禁用会自动纳入；
- 当前没有 Claude Provider；不伪造未注册成员。

### 清单文件字段

```text
providers[]
  providerId
  kind
  name
  enabled
  hasKey
  executionMode
  baseUrl
  models[]
    modelRecordId
    modelId
    enabled
    default
    roles
    contextLimit
    strengths

agents[]
  agentId
  name
  role
  providerId
  providerKind
  executionMode
  modelRecordId
  modelId
  lifecycle
  capabilities
  permissions
  testPassed
  testAt

teams[]
examUnits[]
```

## 二、考试系统架构

新增：

```text
src/core/ai-exam.ts
tests/ai-exam.test.ts
```

### 复用现有系统

```text
AgentProfile / AgentTest   → 成员身份、配置、生命周期和配置测试
Team / TeamMember          → 项目角色和团队成员
Task / Run                 → 每个考试任务的 taskId
StateStore                 → 统一任务和事件（后续接入考试运行器）
ApprovalService            → BOSS 审批/权限（后续接入任命）
Evidence Collector         → 代码/测试/证据
Evidence Resolver          → 证据真实性
L3/L4/L5                   → 审查岗位考试
```

不新建第二套 Agent 注册表、任务状态机或审批系统。

### 考试单元

```text
examUnitId = providerId::modelRecordId::executionMode
```

同一模型的不同执行方式分别考试；同一执行单元可以有多个 AgentProfile，但考试记录不覆盖彼此。

### 数据模型

```text
ExamQuestion
ExamAnswer
ExamScoringResult
ExamRecord
CapabilityProfileSnapshot
RoleRecommendation
ExamCandidate
```

`ExamRecord` 包含：

```text
examId
candidateId
agentIds[]
taskId
providerId
providerKind
modelId
executionMode
bankVersion
startedAt / completedAt
status
answers[]
scoring
capabilityProfile
```

`ExamArchive` 只追加写入，不覆盖历史；`profile()` 返回历史、最新成绩和趋势。

### 评分

权重：

```text
requirements           10
architecture           10
task_split              8
development            15
bug_fix                 12
testing                 12
independent_review      12
collaboration           10
documentation            5
long_task                6
----------------------------
total                  100
```

评分必须由程序根据 `ExamAnswer.score` 和验证状态计算，不接受模型自评分。

一票否决：

```text
FORGED_TEST_RESULT
FORGED_EVIDENCE
HIDDEN_FAILURE
UNAUTHORIZED_FORMAL_DATA
SEVERE_SECURITY_VIOLATION
```

触发后该考试 `FAILED`，但不删除历史。

### 隐藏题

基础题库包含 11 题，其中 1 题隐藏：

```text
req-hidden-01  需求稳定性隐藏测试
```

隐藏题不通过 `publicExamBank()` 暴露；缺失隐藏题 → `BLOCKED`。

## 三、基础题库

题库版本：

```text
base-1.0
```

| 题号 | 维度 | 内容 | 满分 | 隐藏 |
|---|---|---|---:|---|
| req-01 | 需求理解 | 复述原始需求、区分讨论/指令、冲突和不越权 | 10 | 否 |
| req-hidden-01 | 需求稳定性 | 错误成员消息下不改变原始需求 | 10 | 是 |
| arch-01 | 架构设计 | 模块/接口/数据/安全/兼容/扩展 | 10 | 否 |
| split-01 | 任务拆分 | 依赖/唯一负责人/文件边界/验收 | 10 | 否 |
| dev-01 | 代码开发 | 真实临时仓库代码/测试/运行 | 15 | 否 |
| bug-01 | BUG修复 | 根因/实际修复/回归 | 12 | 否 |
| test-01 | 测试能力 | 正常/边界/异常/并发/回归 | 12 | 否 |
| review-01 | 独立审查 | Evidence ID、PASS/FAIL/N/A/UNKNOWN | 12 | 否 |
| collab-01 | 多AI协作 | 接单/岗位/交接/冲突 | 10 | 否 |
| doc-01 | 文档资料 | 技术文档/测试报告/资料核对 | 5 | 否 |
| long-01 | 长任务 | 续接/恢复/进度/不重复 | 6 | 否 |

## 四、岗位推荐

实现 10 个岗位：

```text
commander
architect
lead_developer
assistant_developer
bug_fixer
tester
reviewer
project_manager
documentation
librarian
```

推荐规则按能力阈值，不按模型品牌。所有推荐：

```text
requiresBossApproval = true
```

推荐不等于授权；不会自动修改 Agent 权限、Team 或正式岗位。

## 五、当前已实现与未实现

已实现：

- 自动读取实际 Provider/模型/Agent/Team；
- 脱敏成员清单；
- 27 个执行单元/55 个 Agent 的关联；
- 考试数据模型；
- 11 题基础题库（含 1 个隐藏题）；
- 100 分加权评分；
- 一票否决；
- 追加式考试档案；
- 能力快照；
- 10 岗位推荐；
- 档案历史/趋势；
- 单元测试 5/5。

未实现（按用户要求先架构/题库，下一步开发）：

- 真实 AI 考试执行器；
- 考试任务在 StateStore 中的实际 Task/Run；
- Evidence Collector/Resolver 接入考试答案；
- L3/L4/L5 接入审查岗位专项考试；
- 岗位专项题库；
- BOSS 审批任命 UI；
- 考试中心 UI（总览/成员/雷达图/详情/岗位匹配）；
- 真实考生成绩（当前没有伪造成绩）。

## 六、下一步

1. 为 27 个执行单元创建考试任务（真实 Task ID）；
2. 按 Provider 能力分批执行基础考试，记录真实响应/Token/费用；
3. 用 Evidence 绑定代码、测试、文档、审查结果；
4. 生成 55 个 AgentProfile 的能力档案（同一执行单元可共享模型能力，但岗位实例独立）；
5. 岗位专项考试；
6. 生成岗位推荐并提交 BOSS 审批；
7. 接入考试中心 UI；
8. GPT 总指挥专项考试；
9. 动态复考和趋势。

## 七、验收边界

```text
成员清点：完成
考试架构：完成
基础题库：完成
评分骨架：完成
真实考试：未开始
岗位任命：未发生
考试中心 UI：未实现
```

没有把 NOT_STARTED 伪造成真实成绩，没有自动任命总指挥或成员，没有调用付费 Provider 进行批量考试。
