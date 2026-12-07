# GPT 整改已知缺陷

日期：2026-12-02

## P0

1. `AgentRegistry.register()` 仍允许调用方直接传 `examStatus: PASSED` 和自定义 permissions；没有可信考试服务签发。
2. 真实 Provider 开发闭环未实现/未授权。
3. UI-04/05 仍需手动审批 ID，无完整审批列表/差异。

## P1

4. 统一状态机未接管现有 Requirement/Plan/Task/Run/Review/Delivery 写路径。
5. 自动恢复只回收 Lease，不自动启动 Worker/加载检查点。
6. 项目隔离无 HTTP 项目授权、SSE 隔离、文件系统边界。
7. 权限未按任务类型区分 `review.execute`/`test.execute`。
8. 模型版本变化后的重考规则未接 claim。
9. UI 无浏览器 E2E/截图。
10. 三份账本未自动统一。

## P2

11. 首次全量 UI05 临时 Git 失败，属环境时序，仍需根因修复。
12. 无真实 AI/Windows 安装/三项目证据。
