# P3-14-02-R3 验收矩阵

## 真实生产 Consensus

| 场景 | 模式 | 结果 | 状态 |
| --- | --- | --- | --- |
| 三模型全部批准 | positive | final=true, commit=8b96266 | REAL_PASS |
| 硬编码密码 | password | Consensus/Final Blocked，无 commit | REAL_PASS |
| Qwen Reviewer 超时 | timeout | Blocked，无 Final/commit | REAL_PASS |
| DeepSeek 非法 JSON | invalid | Blocked，无 commit | TEST_PASS（故障夹具） |
| 测试假密码 | conflict | 三模型 Critical，Blocked，无 commit | REAL_PASS（一致阻止） |
| 并行隔离 | parallel | 任务2 Completed/批准；全局集成被任务1阻止 | PARTIAL |

## 三条 Reviewer 明细

| 模式 | Reviewer 结果 |
| --- | --- |
| positive | qwen/deepseek/openai 全部 approved |
| password | qwen/deepseek/openai 全部 Critical |
| timeout | Qwen error；DeepSeek/OpenAI approved；Consensus Blocked |
| invalid | DeepSeek ReviewOutputError；Qwen/OpenAI approved；Consensus Blocked |
| parallel | 任务1三模型 Critical；任务2三模型批准 |

## Final / Integrator

| 项目 | 状态 |
| --- | --- |
| 密码负例 Final | 执行且失败 |
| 密码负例 Integrator | 未执行 |
| 密码负例 commit | 无 |
| 正向 Final | 通过 |
| 正向 Integrator | commit 8b96266 |
| Reviewer 故障后 Final | 不执行 |
| Reviewer 故障后 commit | 无 |

## 并行隔离

任务 1：

```text
moduleA + password -> three Critical -> Blocked
```

任务 2：

```text
moduleC -> three approved; task Completed
```

任务 2 未被取消、未被写成失败，但全局 Integrator 没有集成它，因为当前集成要求所有 leaf 通过。

## 默认路径

`MDC_REVIEW_CONSENSUS` 未设置时单 Reviewer 路径仍通过全量测试。

## 测试

```text
npm test = 97/97
dashboard = 11/11
visual = 14/14
restart = 12/12
```
