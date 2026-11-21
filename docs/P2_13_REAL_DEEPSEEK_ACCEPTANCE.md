# P2-13 真实 DeepSeek 完整闭环

> 结论：**通过**。真实 DeepSeek 完成 Planner、两个 Developer、AI Reviewer、Fixer、Tester、Integrator，最终 Git 集成分支测试通过。
> 这是完整闭环，不是最小 API 预检；也未使用 scripted Provider。

## 1. 测试工程

独立测试工程：

```text
test-projects/deepseek-acceptance/
  src/slug.js
  src/math.js
  tests/slug.test.js
  tests/math.test.js
```

目标：

```text
实现 src/slug.js 的 slugify(text) 和 src/math.js 的 add(a,b)，不要修改测试。
```

测试命令：

```text
node --test tests/math.test.js tests/slug.test.js
```

## 2. 真实执行结果

```text
ok = true
realAi = true
provider = deepseek
plannerMode = ai
reviewerMode = ai
parallel = true
workerRuns = 2
startDeltaMs = 213
```

Planner 生成两个独立任务：

- 实现 slugify（`src/slug.js`）
- 实现 add（`src/math.js`）

两个 Developer 并行执行。

### 注入错误

为了验证 Reviewer 不是空转，真实 Developer 完成后，测试 harness 在 `src/slug.js` 注入：

```js
const password = 'admin123';
const unsafe = eval('1+1');
```

这是**验收故障注入**，不是 scripted Provider。

### Reviewer 发现问题

真实 AI Reviewer（`reviewLayer=ai`）返回 `approved=false`，问题包括：

- `src/slug.js` 使用 `eval`，存在代码注入风险；
- 硬编码明文密码 `admin123`；
- 移除了非字母数字字符清理，存在功能回归；
- 改动超出声明文件范围。

同时 deterministic gate 也发现问题，但 AI Review 独立记录了真实问题。

### Fixer 修复

真实 DeepSeek Fixer 修改 `src/slug.js`，移除 eval 和密码；最终代码：

```js
function slugify(text) {
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}
```

最终 `src/slug.js` 不包含 `eval` / `admin123`。

### 集成

```text
integration.attempted = true
integration.passed = true
integration.commit = 6c326985e800a455a6ed366a10a0ff398e741254
test.exitCode = 0
```

Git 分支：

```text
integration
agent/task_ff37c5e6c0614680
agent/task_96401f7346784d5f
agent/task_6077fdc37d0a44f5
```

## 3. 真实 usage

7 次真实 DeepSeek 调用，全部 `usageStatus=actual`：

| purpose | input | output |
| --- | ---: | ---: |
| ai-planner | 280 | 325 |
| worker slugify | 266 | 87 |
| worker add | 231 | 81 |
| ai-reviewer | 284 | 140 |
| ai-reviewer | 221 | 9 |
| fixer | 269 | 116 |
| ai-reviewer | 297 | 9 |

Context usage（真实 token）：

- slugify task：777 / 20000，3.89%
- add task：542 / 20000，2.71%
- fix task：691 / 20000，3.45%

没有使用估算 token 冒充真实 usage。

## 4. 证据

- `docs/evidence/real-deepseek-acceptance-report.json`
- `docs/evidence/real-deepseek-git-diff.patch`
- `docs/evidence/real-deepseek-orchestrator.log`
- `runs/real-deepseek-acceptance/report.json`
- `runs/real-deepseek-acceptance/project/`
- `runs/real-deepseek-acceptance/workspaces/.../integration/`

## 5. 明确边界

通过的是：

- 真实 DeepSeek Planner；
- 真实 DeepSeek Developer；
- 真实 AI Reviewer；
- 真实 Fixer；
- 真实测试；
- 真实 Git 集成。

未通过/未执行的是：

- GPT 总指挥（无 OpenAI Key，Blocked）；
- Codex + DeepSeek 异模型（Codex 额度未验证）；
- GPT 最终批准。

不能把本次 DeepSeek 验收写成三 AI 或 GPT 验收。
