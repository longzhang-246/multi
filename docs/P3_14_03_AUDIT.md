# P3-14-03 六向故障接管审计

## 基线

```text
HEAD = 362f5fb
branch = p3-14-03
```

## 现有接管

`AgentHandoffCoordinator`：

- 分类 timeout/quota/auth/unavailable/rate/process/context/heartbeat；
- 保存 checkpoint、diff、tests、usage；
- 同 Worktree 续接；
- 选择不同 Provider；
- 更新 task.provider；
- 设置 Ready；
- 记录 handoff/takeover。

`ProviderFailureHandler` 已支持任意候选 Provider；本轮增加 `takeoverPreference` 以验证精确方向。

## 六向

期望：

```text
DeepSeek → Qwen
DeepSeek → GPT
Qwen → DeepSeek
Qwen → GPT
GPT → DeepSeek
GPT → Qwen
```

## 关键缺陷

1. `takeover` 事件的 `from` 使用了更新后的 task.provider，导致记录成目标 Provider；
2. 没有精确方向偏好；
3. `Completed → Blocked` transition 缺失，Review 已阻止但 Dashboard 仍显示 Completed；
4. 没有独立六向真实矩阵脚本。

## 状态机

已增加合法的：

```text
Completed → Blocked
```

Blocked 任务不进入 Integrator；历史事件保留。

## 结论

接管基础设施可复用，但六向必须逐个真实执行；一个方向失败不能标记通过。
