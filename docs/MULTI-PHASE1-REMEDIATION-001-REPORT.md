# MULTI-PHASE1-REMEDIATION-001 阶段1整改报告

- 阶段：1/5
- 基线：`4119f61`
- 分支：`feature/multi-1.0-five-stage`
- 状态：技术整改完成；等待 BOSS；全量回归 411/411
- 本报告不进入阶段2

## 一、任务一：WorkerSupervisor 全量回归失败

### 1.1 真实时序

测试运行器 `scripts/test-stable.js`：

```text
先单独跑 orchestration-service.test.js
再把剩余 119 个测试文件放进同一个 Node 进程并行跑
```

`final-closure.test.ts` 的 WorkerSupervisor 用例：

```text
父任务 worker 收到 usage（9000 tokens）
→ ContextManager.observeUsage
→ 达到 70% 续接阈值
→ 创建 continuation task
→ Scheduler 启动 continuation worker
→ WorkerSupervisor 读取环境变量 MDC_SCRIPTED_TOKENS
→ ScriptedProvider 上报 usage
→ 断言 continuation 有 actual usage
```

### 1.2 根因

不是规则继承失败，也不是 Usage 账本丢失，而是**测试的进程级环境变量竞态**：

- `tests/final-closure.test.ts` 设置 `process.env.MDC_SCRIPTED_TOKENS = '9000'`；
- `tests/t006-p1-close.test.ts` 同时设置 `'8000'`；
- 两个测试并行运行，并在 `finally` 中 `delete process.env.MDC_SCRIPTED_TOKENS`；
- WorkerSupervisor 在 spawn 时复制环境变量；
- 如果续接 Worker 在另一个测试删除/改写环境变量后 spawn，ScriptedProvider 读不到 tokens；
- 它不产生 usage，但 continuation 任务本身已创建；
- 于是断言 `usage.some(taskId===continuation && actual)` 失败。

这解释了：

```text
全量 409/410 失败
隔离 final-closure 5/5 通过
```

### 1.3 修复

产品代码新增**每次 Orchestrator 独立的 workerEnv**，不再依赖进程全局环境：

```text
OrchestratorOptions.workerEnv
AgentRuntimeOptions.workerEnv
AgentRuntime 合并到 WorkerSupervisor 的隔离环境
```

测试改为：

```text
workerEnv: { MDC_SCRIPTED_TOKENS: '9000' }
workerEnv: { MDC_SCRIPTED_TOKENS: '8000' }
workerEnv: { MDC_SCRIPTED_TOKENS: String(total) }
```

未改断言、未放宽阈值、未改 65/70/75 规则。

### 1.4 第二个并发失败

修掉 WorkerSupervisor 竞态后，全量运行暴露：

```text
V1.2 workspace APIs expose real project files and Git diff with path isolation
git config user.name Test 失败
```

根因是测试在并行运行时对临时仓库执行 `git config` 写操作，偶发文件系统/Git 配置写入冲突。修复：

```text
不写 .git/config
commit 时通过 GIT_AUTHOR_NAME/EMAIL、GIT_COMMITTER_NAME/EMAIL 提供身份
```

未改路径隔离、文件读取、diff 断言。

### 1.5 修复前后证据

```text
修复前：docs/evidence/MULTI-1.0-PHASE1-TEST.log
        409/410，失败 WorkerSupervisor usage
隔离前：docs/evidence/MULTI-1.0-PHASE1-ISOLATED-TEST.log
        5/5
修复后：docs/evidence/MULTI-1.0-PHASE1-TEST-AFTER.log
        （最终全量结果）
```

修复后连续两次全量 411/411（AFTER + STABILITY 日志）；含隔离阶段多执行的 1 个子测试。最终以日志为准；不把隔离通过冒充全量通过。

## 二、任务二：BOSS 决策整理

原 13 项合并为 **7 个决策组**：

```text
D1 需求基线与真实验收（BOSS-004/005/010）
D2 能力→岗位→任命（BOSS-001/007/008）
D3 成品预览范围（BOSS-002）
D4 发布/安装/回滚/保留（BOSS-003/011/012）
D5 付费调用与切换（BOSS-009）
D6 考试中心 UI（BOSS-006）
D7 安装版 provenance（BOSS-013）
```

详见：

```text
docs/MULTI-1.0-BOSS-DECISIONS.md
```

13 个原决策 ID 全部保留；7 组仍全部 PENDING_BOSS；未自行批准。

## 三、任务三：87 项需求总账核对

### 3.1 唯一 ID

```text
原始需求记录：87
唯一 REQ ID：87
唯一 CR 范围：78
工作包：15
```

- 87 个 REQ ID 无重复；
- 6 组语义重叠合并为 CR 范围；
- 87 → 78，不多算 9 条；
- `REQ-M08-009` 是“去重收口”工作项，不是重复行；
- 15 个工作包覆盖全部 87 条记录/78 个范围。

### 3.2 状态

原始：

```text
DONE 16 / PARTIAL 45 / NOT_STARTED 20 / DEFECT 2 / DUPLICATE 1 / UNKNOWN 3
```

去重范围：

```text
DONE 16 / PARTIAL 39 / NOT_STARTED 18 / DEFECT 1 / DUPLICATE 1 / UNKNOWN 3
```

进度：

```text
原始未完全完成：71/87
去重后未完成：62/78
```

### 3.3 阶段依赖

- 阶段1：需求治理；
- 阶段2：基础管理；
- 阶段3：协同开发；
- 阶段4：质量/预览；
- 阶段5：真实项目/发布；
- 每阶段必须独立验收和 commit；
- 依赖 DAG 见 `MULTI-1.0-DEPENDENCY-DAG.md`。

## 四、验收条件

```text
全量回归：修复前 409/410；修复后连续两次 411/411 通过
需求无重复计数：已建立 87 原始 / 78 唯一范围
BOSS 决策清单：7 组，全部 PENDING
工作区：提交前检查
独立 Git commit：待提交
阶段1报告：本文件 + STAGE1-COMPLETION
```

## 五、边界

- 不进入阶段2；
- 不自动任命；
- 不冻结需求；
- 不降低门禁；
- 不把历史 410/410 当本轮；
- 不把隔离测试通过当全量通过。
