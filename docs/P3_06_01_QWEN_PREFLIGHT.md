# P3-06-01 Qwen 真实 API 预检

## 环境

实际检查（不输出 Key）：

```text
Windows User DASHSCOPE_API_KEY = true
Machine DASHSCOPE_API_KEY = false
QWEN_BASE_URL = https://dashscope.aliyuncs.com/compatible-mode/v1
QWEN_MODEL = qwen-max
```

Supervisor 已安全重启，新 PID 读取 Qwen 环境：

```text
qwenAvailable = true
qwenAuthenticated = true
reason = 已配置 Key（qwen-max）
```

## 真实请求

```text
POST /chat/completions
HTTP 200
modelIdentity = qwen-max
content = QWEN_PREFLIGHT_OK
usage = 20 input / 6 output / 26 total
```

## 预算

```text
budgetPreflightPassed = true
budgetEnforced = true
```

真实请求使用临时 BudgetManager；超限硬限制验证有效。

## 报告字段

```json
{
  "environmentDetected": true,
  "supervisorReloaded": true,
  "apiConnected": true,
  "realModelResponse": true,
  "usageAvailable": true,
  "budgetPreflightPassed": true,
  "budgetEnforced": true,
  "overallPassed": true,
  "httpStatus": 200,
  "modelIdentity": "qwen-max"
}
```

证据：`docs/evidence/qwen-preflight-report.json`

## 结论

Qwen Provider 真实 API 预检 **通过**，可标记 qwen Online。

这不等同于 Qwen Commander 完整验收；完整验收见 P3-06-02。此阶段没有启动大型自主编程任务。
