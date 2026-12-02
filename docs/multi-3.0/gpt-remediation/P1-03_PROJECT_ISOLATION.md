# P1-03 项目隔离报告

日期：2026-12-02  
状态：**IN_PROGRESS**

## 已验证

`tests/multi3/closeout-isolation.test.ts` PASS：

- Project A/B Workbench 返回各自 Plan
- A/B 任务不互串
- A/B 群聊消息不互串
- A/B Plan ID 不同

## 未验证/未修复

- HTTP API 没有统一项目成员授权，BOSS 可读任意 projectId。
- SSE 没有项目订阅隔离。
- 文件系统没有项目根目录强制边界。
- Agent 项目权限只校验 project_agents，未校验读取 API。
- Plan 审批没有按项目授权。
- Review/Delivery 跨项目访问未测。
- 没有恶意修改 projectId 的反向测试。
- 没有两项目并行 Worker 测试。

## 结论

```text
数据查询隔离：部分
服务端授权/SSE/文件隔离：未完成
P1-03：IN_PROGRESS
```
