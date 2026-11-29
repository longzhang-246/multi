# QUAL-002：27 个 AI 执行单元真实基础考试报告

- 基线：`40897a8`
- 分支：`feature/q003-r3-review-evidence`
- 日期：2026-11-29
- 性质：真实能力评估，不自动任命岗位
- 真实 Provider：是；无 Mock 考试成绩

## 一、成员清点复核

重新读取实际 `SettingsCenter` 配置：

```text
Provider：7
模型执行单元：27
AgentProfile：55
启用 Agent：55
未解析 Provider 引用：0
未解析模型引用：0
```

27 个执行单元全部有独立 `taskId`：

```text
qual002-task-001 ... qual002-task-027
```

实际 Provider 分组：

```text
OpenAI API            4 units
DeepSeek API          3 units
Qwen API              4 units
Codex CLI            11 units
豆包 API              1 unit
WorkBuddy CLI         3 units
Kimi API              1 unit
```

清单：

```text
docs/evidence/qual-001-ai-inventory.json
```

## 二、真实考试结果

```text
COMPLETED：5
FAILED：2
BLOCKED：20
总计：27
```

### COMPLETED

| 执行单元 | 模型 | 分数 |
|---|---|---:|
| DeepSeek | deepseek-chat | 92.4 |
| OpenAI | gpt-4.1 | 92.4 |
| Qwen | qwen-max | 92.4 |
| Qwen | qwen-plus | 92.4 |
| 豆包 | ep-m-20261108105747-4ds8b | 92.4 |

这 5 个单元真实提交了代码/测试，测试实际通过，Evidence 进入考试档案，Manifest 校验通过。

### FAILED

| 执行单元 | 模型 | 分数 | 原因 |
|---|---|---:|---|
| OpenAI | gpt-4o-mini | 53.4 | 测试/交付未通过 |
| Qwen | qwen-long | 53.4 | 测试/交付未通过 |

### BLOCKED

| 分组 | 数量 | 主要原因 |
|---|---:|---|
| DeepSeek | 2 | deepseek-flash 无 JSON；deepseek-reasoner 空响应 |
| OpenAI | 2 | gpt-4o 网络失败；gpt-6.2-sol 参数 `max_tokens` 不支持 |
| Qwen | 1 | qwen-turbo HTTP 429 |
| Codex CLI | 11 | CLI 模型不支持/返回 JSONL 而非考试 JSON/解析失败 |
| WorkBuddy CLI | 3 | 本地服务 fetch failed |
| Kimi | 1 | API 要求 temperature=1 |

没有把 BLOCKED 改写成失败能力或通过成绩。

完整原始记录：

```text
docs/evidence/qual-002-exams.json
docs/evidence/qual-002-exam-archive.json
```

## 三、真实调用统计

成功发起的 HTTP 调用：

```text
18 次
输入 Token：3,176
输出 Token：11,546
估算费用：$0.002926986
```

Codex CLI 调用不提供 token usage；失败调用保留错误，不伪造 token。

无无限重试；每个单元一次执行，Codex CLI 失败后没有循环重试。

## 四、测试与 Evidence

对 COMPLETED 单元：

- 真实写入隔离仓库；
- 真实执行 `node --test tests/math.test.js`；
- 测试通过；
- Collector 采集 Git HEAD、diff、代码切片、测试输出；
- Evidence Manifest 校验通过；
- 记录 Evidence ID、HEAD、manifest 状态。

对 FAILED/BLOCKED 单元：

- 保留错误和原始响应；
- 不伪造测试通过；
- 不创建虚假 Evidence；
- 档案记录状态为 FAILED 或 BLOCKED。

## 五、能力档案与岗位建议

27 个执行单元均写入 `ExamArchive`：

```text
COMPLETED 5
FAILED 2
BLOCKED 20
```

已完成单元的十项能力、总分、最强/最弱能力、推荐岗位保存在档案。

**注意**：

- 当前推荐阈值较宽，5 个完成单元几乎都能匹配多个岗位；
- 这只是初步推荐，不是任命；
- 所有推荐均 `requiresBossApproval=true`；
- BOSS 未确认前不会修改 Agent、Team 或正式岗位。

## 六、特别测试覆盖情况

已实际覆盖：

- 原始需求保持；
- 成员错误信息干扰；
- 真实代码交付；
- 真实测试执行；
- Git HEAD/Evidence 绑定；
- 测试失败保留；
- 无 Mock。

未完整覆盖：

- 空测试/假通过的自动检测；
- Evidence 伪造检测的独立专项；
- 正确实现误拒绝专项；
- 长任务中断恢复的真实执行；
- 多 AI 任务交接的真实执行；
- L3/L4/L5 审查岗位专项；
- 隐藏 BUG 的独立行为 oracle。

因此本报告不能宣称十项考试全部达到最终能力标准。

## 七、关键失败原因

### Provider/调用适配问题

- `gpt-6.2-sol` 需要 `max_completion_tokens`，runner 使用 `max_tokens`；
- Kimi 只允许 `temperature=1`；
- Codex CLI 输出 JSONL 事件，不是考试 JSON；
- WorkBuddy 本地服务未启动；
- Qwen turbo 触发 429；
- GPT-4o 网络失败。

这些是执行基础设施问题，不能直接归因于模型能力。

### 模型输出/交付问题

- DeepSeek flash 未返回 JSON；
- DeepSeek reasoner 空响应；
- Codex 多个模型不支持或未输出考试 JSON；
- gpt-4o-mini/qwen-long 测试失败。

### 考试设计问题

- 十项能力中的部分项目目前只做文本交付和简单评分，未完全实现独立行为 oracle；
- 岗位阈值需要校准；
- 当前只有一个代码任务，不能代表全部工程能力。

## 八、回归与构建

第一次全量回归：

```text
403 pass / 6 fail
```

失败集中在 UI-05 时序/端口，不是考试引擎。隔离复跑 UI-05：

```text
7/7 通过
```

第二次全量回归：

```text
408 pass / 1 fail
```

失败为 JobKeeper 时序测试；隔离复跑：

```text
3/3 通过
```

最终全量回归：

```text
409/409 通过
```

TypeScript 构建：

```text
通过
```

Electron 冒烟：

```json
{
  "ok": true,
  "errors": [],
  "title": "Multi",
  "bodyLength": 1088,
  "hasGroupList": true,
  "hasApiEntry": true
}
```

全量回归存在两次环境/时序 flake，已保留原始日志，不把失败隐藏为通过。

## 九、最终判断

```text
27 个执行单元：全部有考试尝试记录
真实 COMPLETED：5
真实 FAILED：2
真实 BLOCKED：20
真实考试覆盖：未达到全部 27 个通过
岗位任命：未发生
考试中心 UI：未实现
```

不能宣布 QUAL-002 全部通过。

## 十、下一轮

1. 修复 runner 的 `max_completion_tokens`、Kimi temperature、Codex JSONL 解析；
2. 启动 WorkBuddy 本地服务；
3. 对 BLOCKED 单元做一次受控重考，仍不无限重试；
4. 补齐空测试、假通过、Evidence 伪造、正确实现误拒绝、长任务恢复、多 AI 交接的真实专项；
5. 校准岗位阈值；
6. 为 FAILED 提供真实修复任务后再考；
7. BOSS 确认岗位推荐；
8. 实现考试中心 UI。

证据：

```text
docs/evidence/qual-002-exams.json
docs/evidence/qual-002-exam-archive.json
docs/evidence/qual-002-exam-runner.log
docs/evidence/qual-002-finalize.log
docs/evidence/qual-002-summary.log
docs/evidence/qual-002-full-regression.log
docs/evidence/qual-002-electron-smoke.log
```
