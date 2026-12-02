# Phase 3 Batch 2 测试报告

日期：2026-12-02

## 结果

```text
Multi3 测试文件：35
失败：0

旧系统回归：415
通过：415
失败：0
```

日志：

```text
TEST_LOGS/multi3/*.log
TEST_LOGS/legacy/legacy-415.log
```

## 新增/更新的专项测试

| 测试 | 覆盖 |
|---|---|
| batch2-projects.test | 项目创建/列表/编辑/暂停/恢复/关闭；工作台；关键路径阻塞 atRisk |
| batch2-crash.test | 真实 Worker 进程强制终止、Lease 过期恢复、旧 Fencing 拒绝 |
| batch2-delivery.test | 预期 SHA、文件篡改后 HASH_MISMATCH/BLOCKED |
| batch2-ui.test | workbench.html/projects.html、六导航真实 API |
| phase3-core.test | Outbox 重试/死信、Handoff 审批、pause/resume/retry |
| e2e.test | 交付反向追溯 artifacts/tasks/review |

## 失败记录

第一次全量运行 `summary-quality.test` 失败：

```text
table deliveries has 8 columns but 7 values were supplied
```

原因：新增 `accepted_approval_id` 后测试夹具未更新。已修复测试夹具，重跑 35/35 通过。

## 结论

```text
自动化测试：PASS
真实 AI：未测
真实 Windows 安装：BLOCKED
```
