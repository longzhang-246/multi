# P3-13-R1 GPT Fixer 根因修复与真实闭环

## 根因

Fixer 原先由 `WorkspaceManager.createTaskWorktree` 从 `project.baseBranch` 创建新 worktree。

但注入的密码在父任务 worktree 的提交中：

- Fixer 看到的是 base 副本；
- Fixer 修改的是自己的副本；
- 父任务 worktree 仍保留密码；
- Final Reviewer 聚合父/修复 diff 时正确发现残留密码；
- Integrator 只合并 leaf task 的 workspace，Fixer 无独立 workspace，导致最终分支遗漏父分支。

因此不是 Prompt 问题，而是 **Fixer worktree 父链错误 + Integrator 分支选择错误**。

## 修复

文件：

- `src/core/agent-runtime.ts`
  - `findExecutionWorkspace(task)`：Fixer 优先复用 `parentTaskId` 的 active worktree；
  - 不再从 base 新建看不到父 diff 的副本。
- `src/core/orchestrator.ts`
  - `workspaceForTask(task)`：Review/Final/Integrate 统一按父 worktree 查找；
  - 集成分支使用实际 workspace，不再因 Fixer 无任务 workspace 而漏合并。
- `src/core/orchestrator.ts`
  - 新增 `fixerProvider` 显式验收开关（默认不改变生产 Router）。
- `src/core/supervisor/gpt-supervisor.ts`
  - 增加 raw response/finish_reason/refusal 分类错误。
- `src/core/gpt-reviewer.ts`
  - 空 content 有限重试，保留原始响应。

## 正常修复：REAL_PASS

真实流程：

```text
Qwen Developer（注入密码）
→ GPT Reviewer（openai）
→ GPT Fixer（openai，删除密码）
→ Qwen 复审
→ Qwen Final Reviewer
→ Integrator
→ Git commit
```

结果：

```text
ok = true
commit = 39507afcfacc89ace78a9f5e07a58462ee0e46d6
finalReview.passed = true
```

任务：

```text
worker Completed qwen
fixer  Completed openai
integrator Completed qwen
```

证据：

- `docs/evidence/gpt-fixer-success-report.json`
- `docs/evidence/gpt-fixer-success-summary.json`

## GPT Reviewer 复审

真实跨模型复审通过，GPT Reviewer 读取真实 Git diff，Fixer 后无 Critical。

## GPT Final Reviewer

正常修复路径 Final Reviewer 通过；B 路径此前已由 GPT 担任 Final Reviewer 并真实通过。

## 负例

历史失败证据保留：

- `docs/evidence/gpt-fixer-failed-report.json`
- `docs/evidence/gpt-fixer-failed-summary.json`

该负例中 Final Reviewer 正确阻止残留硬编码密码。

本次重新注入负例时，Qwen Planner 额外生成了第二个同文件任务，导致文件冲突并在 Review 前 Blocked；另一次使用 GPT Developer 的负例也被额外测试任务阻断。它们均未进入 Final Reviewer，因此重新负例标记 **FAILED / NOT_REACHED**，不冒充拦截通过。

## 测试

```text
npm test = 92/92
dashboard = 11/11
visual = 14/14
restart = 12/12
```

## Token

正常 GPT Fixer 运行包含：

- Qwen planner/worker；
- GPT Reviewer；
- GPT Fixer；
- Qwen 复审/Final。

真实 usage 已写入 `gpt-fixer-success-summary.json`。
费用仍为 unknown，未核定官方单价。

## 未完成

- 重新负例最终拦截未完成（Qwen Developer 测试阶段失败）；
- GPT Fixer 多次修复上限/人工审批整链未执行；
- 三模型并行/接管未运行；
- R3 DeepSeek 错误仍 BLOCKED。
