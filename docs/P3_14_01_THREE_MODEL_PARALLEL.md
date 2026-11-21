# P3-14-01 三模型真实并行开发

## 结论

**REAL_PASS（主验收）**

同一个 Orchestrator Run 中：

```text
Qwen Commander
├── DeepSeek Developer → src/moduleA.js
├── Qwen Developer     → src/moduleB.js
└── GPT Developer      → src/moduleC.js
```

三个 Provider 真实 API 执行，独立 worktree，任务并行，最终由 Integrator 统一集成。

## 真实结果

```text
ok = true
plan tasks = 3
worker runs = 3
providers = deepseek, qwen, openai
parallel.overlapping = true
startDeltaMs = 460
integration.passed = true
integration.commit = 2167cdb78d5225eff17739018ec8160ad63d5392
finalReview.passed = true
```

Worker：

```text
DeepSeek: src/moduleA.js Completed
Qwen:     src/moduleB.js Completed
GPT:      src/moduleC.js Completed
```

每个 Worker：

- 独立 worktree；
- 独立 branch；
- 独立日志；
- 独立 Token usage；
- 独立测试 `node --test tests/moduleX.test.js`；
- PID = unavailable_inprocess（当前 AgentRuntime 仍在 Supervisor 内）。

真实 Token：

```text
calls = 8
input = 3247
output = 2545
```

集成测试：

```text
node --test tests/moduleA.test.js tests/moduleB.test.js tests/moduleC.test.js
exitCode = 0
```

证据：

- `docs/evidence/three-model-parallel-report.json`
- `docs/evidence/three-model-parallel-summary.json`
- `docs/evidence/three-model-parallel-run.txt`
- `docs/evidence/three-model-parallel-*-response.json`

## 并发时间线

```text
DeepSeek start 06:47:26.857 / end 06:47:28.449
Qwen     start 06:47:27.090 / end 06:47:31.030
GPT      start 06:47:27.317 / end 06:47:32.223
overlap  = true
delta    = 460ms
```

不是三个独立 Run。

## 失败隔离

### GPT 失败

`three-model-failure-openai`：

- GPT Worker timeout；
- DeepSeek/Qwen Worker 继续；
- GPT 任务由跨模型接管后完成；
- 最终测试/集成通过。

### DeepSeek timeout

`three-model-failure-deepseek`：

- DeepSeek Worker timeout；
- Qwen/GPT Worker 继续并完成；
- 集成未完成（整体不得标记成功）；
- 无伪造成功。

证据：

- `docs/evidence/three-model-failure-openai-*`
- `docs/evidence/three-model-failure-deepseek-*`

## 冲突/预算

- Scheduler 同文件冲突测试：`9/9` 通过（含同一文件无依赖声明拒绝）；
- BudgetManager 测试：`3/3` 通过；
- 预算硬上限阻止新 Run（RunQueue 测试）。

## 测试

```text
npm test = 92/92
dashboard = 11/11
visual = 14/14
restart = 12/12
```

## 未完成/限制

- PID 仍 unavailable_inprocess；
- 当前是 in-process Provider 执行，不是独立 Worker 进程；
- 任务级 acceptance 由验收 Harness 按 fileClaims 绑定，生产 Qwen Planner 尚未自动生成每任务测试命令；
- Codex 未参与；
- 集成失败保留 worktree 的专项未执行；
- 三模型接管/Worker/2h soak 仍属于后续阶段。

## 安全

- 不修改 Qwen Commander 决策权；
- Codex quota unknown 未自动调用；
- 文件 claim 不同；
- Critical/High 标准未降低；
- Key 未写入证据；
- 历史证据未覆盖。
