# P3-04 安全与预算

## 已落实

- Token 不进入页面 URL / SSE query / Referer / access log；
- SSE 使用 fetch + `X-MDC-Token`；
- Electron 通过 preload IPC 注入短期凭据；
- 所有 DeepSeek/Codex 执行调用经过 BudgetManager；
- GPT Supervisor 也支持 BudgetManager（provider=`openai`），无 usage 记 unknown；
- 真实 DeepSeek 7 次调用全部 `actual`；
- 单任务预算、每日总预算、最大修复轮数生效；
- 无真实 usage 时 token/cost 保持 `undefined`；
- 估算 Token 只用于预警，不写入 usage/费用。

## 真实状态

```text
DeepSeek API = online
GPT API = 未配置 / Blocked
Codex = 已登录，额度未验证
```

## 仍缺

- Codex 额度实测；
- GPT 真实预算记录（无 Key，无法实测）；
- 低权限文件系统/VM；
- 本地 API TLS；
- 普通命令 suspended launcher。

不能因为 GPT 未配置就使用 scripted 代替总指挥，也不能把 GPT 状态显示成 online。
