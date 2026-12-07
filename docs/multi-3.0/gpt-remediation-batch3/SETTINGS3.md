# 设置页 3.0 交付

日期：2026-12-02  
页面：`dashboard/settings3.html`  
API：`GET/PATCH /api/v3/settings`

## 已实现

持久化到 SQLite `runtime_settings`：

- 全局预算
- 项目预算 JSON
- 最大并发
- 超时
- 重试
- 上下文续接阈值
- 自动暂停

服务端校验：

```text
INVALID_GLOBAL_BUDGET
INVALID_CONCURRENCY
INVALID_TIMEOUT
INVALID_RETRIES
INVALID_CONTEXT_THRESHOLD
INVALID_PROJECT_BUDGET
```

页面保存后重新 GET，刷新后仍存在。

导航“设置”已指向 `/settings3.html`。

截图：

- `SCREENSHOTS/settings3.png`

## 未完成

- Provider/Model/API 凭据管理未迁到新页；旧 `settings.html` 仍保留。
- Token/费用统计未接新页。
- 预算尚未在 Provider 调用入口强制阻断；当前只是持久化配置。
- 并发已被 Scheduler.claim 实际读取；超时/重试/上下文仍未接入。
- 密钥加密保存仍依赖旧 SettingsCenter，新页未改。
- 没有点击级表单保存 E2E（仅 API/页面静态测试）。

## 测试

```text
batch2-ui.test：settings3.html 200
batch2-projects.test：GET/PATCH 持久化
Multi3：45/45 PASS
旧回归：436/436 PASS
```

## 结论

```text
运行参数配置：已持久化
Provider/凭据/Token/费用：未迁移
预算强制：未接入调用入口
设置页 3.0：PARTIAL
```
