# 真实 AI 验收前置条件与命令

> 当前状态：**P2-13 真实 DeepSeek 完整闭环已通过**；P2-14（Codex + DeepSeek）仍被 Codex 额度阻塞；GPT Supervisor 未配置。
>
> P2-13 证据：`docs/P2_13_REAL_DEEPSEEK_ACCEPTANCE.md`、`docs/evidence/real-deepseek-acceptance-report.json`。

## 0. 结果摘要

```text
P2-13 realAi=true, provider=deepseek, integration passed
P2-14 blocked (Codex quota)
P3-01 GPT API blocked (OPENAI_API_KEY absent)
```

## 1. 当前阻塞证据

已完成的真实预检（2026-11-21）：

- `DEEPSEEK_API_KEY` 已存在于 Windows 用户环境变量；
- 新 Supervisor 已读取该环境；
- 最小请求 HTTP 200；
- 模型返回 `DEEPSEEK_PREFLIGHT_OK`；
- usage 65 input / 18 output；
- 预算预检通过，超限策略生效；
- 报告：`docs/evidence/deepseek-preflight-report.json`；
- 未启动大型自主开发任务。

Codex 额度仍以实际调用为准；若 quota 未恢复，Codex Reviewer/Provider 会返回真实失败。

## 2. DeepSeek 验收（P2-13）

```powershell
$env:DEEPSEEK_API_KEY = "..."   # 只在进程环境；不要写入文件/Git
npm run build
npm run desktop
```

然后在 Dashboard “自主开发闭环”输入目标，或：

```powershell
$token = (Get-Content .\data\supervisor.json -Raw | ConvertFrom-Json).token
$body = @{
  projectId = "prj_xxx"
  goal = "实现 src/a.js 与 src/b.js，保证测试通过"
  plannerMode = "ai"
  reviewerMode = "ai"
  maxDurationMs = 900000
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:PORT/api/orchestrator/runs" `
  -Headers @{ Authorization = "Bearer $token"; "content-type" = "application/json" } `
  -Body $body
```

然后轮询 `GET /api/orchestrator/runs/:id` 或订阅 SSE。

必须验证：

1. AI Planner 生成真实 DAG；
2. Developer 写文件；
3. Reviewer 读取真实 git diff；
4. 人为预置错误被发现；
5. Fixer 修改；
6. 真实测试；
7. Integrator 合并；
8. report `realAi=true`。

## 3. Codex + DeepSeek 异模型（P2-14）

### Codex Developer + DeepSeek Reviewer

```powershell
$env:DEEPSEEK_API_KEY = "..."
$env:MDC_PROVIDER = "codex"
# reviewer 默认 DeepSeek
```

### DeepSeek Developer + Codex Reviewer

```powershell
$env:DEEPSEEK_API_KEY = "..."
$env:MDC_PROVIDER = "deepseek"
$env:MDC_REVIEWER_PROVIDER = "codex"
```

要求 Codex 额度恢复；否则 Codex Provider/Reviewer 返回真实 quota 失败，不能标记通过。

## 4. 安全

- Key 只从环境变量/安全凭据读取；
- 不写日志、report、Git；
- BudgetManager 对 AI Planner/Reviewer/Developer/Fixer 调用预检；
- 无 usage 时 `usageStatus=unknown`，不伪造 token/费用。
