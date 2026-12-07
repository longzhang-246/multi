# P3-05-05 自动故障接管

## 1. 实现

- [failure-handler.ts](<E:/codex/Multi-AI-Dev-Console/src/core/failure-handler.ts>)
- [agent-handoff-coordinator.ts](<E:/codex/Multi-AI-Dev-Console/src/core/agent-handoff-coordinator.ts>)
- Scheduler 增加 `onFailure` 钩子；失败时先尝试协调器，成功则任务重新 Ready 并续接。
- Orchestrator 仅在配置了 ModelRegistry 时启用，避免旧模式行为变化。

### 支持错误

- timeout；
- quota exhausted；
- authentication failed；
- provider unavailable / network；
- rate limit；
- process exit；
- context limit；
- heartbeat timeout。

### 策略

- quota/auth：**禁止同 Provider 无限重试**；没有其他可用模型则失败并保留 Handoff；
- timeout/rate/network/process/heartbeat：优先其他可用模型；没有其他模型时允许 **same_model_retry**，且明确标记；
- 普通 retry 不会被标成 cross_model；
- 最多 2 次接管，防止无限循环；
- 没有 worktree / 无法保存 checkpoint 时拒绝接管。

## 2. 文件和 Git 安全

接管前：

1. 找到原 worktree；
2. 保存未提交 diff；
3. 保存 HEAD；
4. 提交 `checkpoint: takeover ...`；
5. 创建 Checkpoint；
6. 保存测试结果和真实 usage；
7. 生成 failure Handoff；
8. 选择 fallback；
9. 更新同一未完成任务的 provider/handoff，重新 Ready。

不会删除原 worktree，不会创建第二个 Agent 同时修改同一文件。同一个任务重新进入 Ready，避免重复完成/重复测试。

## 3. Handoff 内容

```json
{
  "kind": "failure",
  "failedProvider": "deepseek",
  "failureType": "timeout",
  "errorMessage": "...",
  "gitHead": "...",
  "baseCommit": "...",
  "diff": "...",
  "filesChanged": ["src/slug.js"],
  "tests": [],
  "checkpointId": "...",
  "unresolved": ["..."],
  "nextSteps": ["读取 Handoff...", "不要重复修改...", "继续未完成工作..."],
  "takeoverCount": 1
}
```

AgentRuntime 对 `task.handoffId` 已存在注入 Handoff 的 Prompt 逻辑。

## 4. 验证

### 模拟故障

`tests/handoff-coordinator.test.ts`：

- ProviderFailureHandler 超时/额度/认证分类；
- checkpoint/diff/tests/usage/Handoff 保存；
- DeepSeek → Codex 选择（模拟 Registry）；
- 额度未知时拒绝接管；
- Scheduler 故障注入：第一次 timeout → 自动切换 → 第二次完成。

### 真实 DeepSeek 同模型恢复

`scripts/real-deepseek-takeover.js`：

- 真实 DeepSeek Planner；
- 第一次真实 Developer 写入 `src/slug.js` 后注入 timeout；
- 协调器生成 Checkpoint/Handoff，保存 diff；
- 任务重新 Ready；
- 第二次真实 DeepSeek 读取 Handoff（`task.handoffId`）继续；
- 测试通过；
- 集成 commit：`f3300278ee8b431020987152ed96c686362afe52`。

证据：

- `docs/evidence/real-deepseek-takeover-summary.json`
- `docs/evidence/real-deepseek-takeover-report.json`
- `docs/evidence/real-deepseek-takeover-git-diff.patch`
- `docs/evidence/real-deepseek-takeover-agent-logs/`

明确标记：

```text
mode = same_model_retry
```

这不是跨模型接管。跨模型 DeepSeek → Codex 仍 Blocked，因为 Codex 额度 unknown。

## 5. 未完成

- 真实 DeepSeek → Codex / Codex → DeepSeek 接管；
- Agent 进程异常退出的真实 OS 级故障注入（当前是 Provider 层故障）；
- 心跳超时到接管的生产级 watchdog 联调。
