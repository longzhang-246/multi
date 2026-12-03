# Multi 3.0 整改后最终账本（代码 d16a1d9 / 报告 731c742）

## 基线

```text
分支：feature/multi-3.0
代码 HEAD：d16a1d9
报告/证据 HEAD：731c742
Multi3：78/78 PASS
完整 npm test：413/413 PASS
六页点击 E2E：28/28 断言 PASS
正式 2.2.85/数据库：未修改
主分支：未合并
MSI：未发布
```

## P0

```text
P0-01 测试结果防伪：TESTED
P0-02 考试凭证可信化：TESTED（DPAPI CurrentUser）
P0-03 审计签名锚点：TESTED
```

## P1

```text
P1-01 Windows 沙箱：PARTIAL（文件/子进程明确拒绝；网络 TIMEOUT=UNPROVEN；VM BLOCKED）
P1-02 现有项目接管：PARTIAL（插件门禁+签名审批 TESTED；Worktree/所有写入口未全覆盖）
P1-03 审查绑定 COMPLETED Run：TESTED
P1-04 Auto Runner：PARTIAL（项目 cwd/文件证据/verify TESTED；Worktree/子进程 owner_pid 未覆盖）
P1-05 迁移 WAL/Review 映射：TESTED（fixture；正式副本 BLOCKED）
P1-06 插件 UI 路由与逐动作 DB 核对：TESTED
P1-07 交付签收前复验：TESTED
P1-08 MCP 权限/SSRF：PARTIAL（安全边界 TESTED；未接产品调度，保持禁用）
```

## P2

```text
预算幂等键：TESTED
plugin_usage：TESTED
撤销 cancelledRuns：TESTED
owner_pid：PARTIAL
项目审批验签：TESTED
MCP SSRF：TESTED
```

## BLOCKED（外部）

```text
真实 AI 联考 / A-B-C 项目（无付费凭据/额度）
Windows 正式安装/升级/回滚（无隔离 VM）
网络沙箱明确拒绝证明（当前仅 TIMEOUT）
MSI 签名/发布（无证书/批准）
正式 2.2.85 数据迁移（无隔离副本）
GPT 独立复审 / BOSS 最终验收
```

## 结论

```text
本地可修复项：已完成或明确 PARTIAL
产品整体：未完成
外部验收：BLOCKED
正式发布：禁止
```

完整整改明细见 `docs/multi-3.0/GPT_REMEDIATION_FINAL_REPORT.md`。
