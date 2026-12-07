# Multi 3.0 Phase 2 证据索引

日期：2026-12-02

## 环境

```text
Windows
开发目录：E:\codex\Multi-AI-Studio-3.0-dev
分支：feature/multi-3.0
HEAD：6cbbfac
Node：20.x（项目自身 runtime 验证用的内置 Node 20.20.2）
SQLite：better-sqlite3 11.10.0
```

## 证据文件

| 文件 | 内容 |
|---|---|
| BASELINE_REPORT.md / baseline.txt | T01 基线、HEAD、MSI、备份 |
| TASK_LEDGER_AUDIT.md / TASK_LEDGER.json | T02 60 项逐项审计 |
| REQUIREMENT_PLAN_TEST.md | T03 需求/Plan |
| SCHEDULER_STRESS_TEST.md | T04 DAG/调度 |
| BOSS_SECURITY_AUDIT.md | T05 BOSS 审批 |
| AGENT_COLLABORATION_TEST.md | T06 成员/群聊 |
| FILE_SECURITY_TEST.md | T07 文件安全 |
| DELIVERY_GATE_TEST.md | T08 交付门禁 |
| MIGRATION_VALIDATION.md | T09 迁移 |
| WINDOWS_INSTALLATION_TEST.md / windows-install-test.ps1 | T10 安装（BLOCKED） |
| REAL_PROVIDER_E2E_PLAN.md / real-provider-e2e.template.js | T11 真实 Provider 准备（BLOCKED） |
| THREE_PROJECT_ACCEPTANCE_PLAN.md | T12 三项目场景 |
| UI_ACCEPTANCE_REPORT.md | T13 UI |
| FINAL_REPORT.md | 大白话总报告 |
| logs/multi3/*.log | 30 个 Multi3 测试原始日志 |
| logs/legacy/legacy-415.log | 415 旧回归原始日志 |
| multi3-test-summary.json | 30 测试退出码汇总 |
| HASHES.sha256 | 文件哈希 |

## 未打包的大文件

以下只记录路径与哈希，不放进 ZIP：

```text
MSI：E:\codex\multi-3.0-release\dist-3.0.0\Multi-3.0.0-win-x64.msi
HEAD 归档：E:\codex\backups\multi3-phase2-baseline-6cbbfac.zip
```

原因：MSI 约 225 MB，HEAD 归档约 68 MB。

## 不复述的内容

- 没有提供私钥/API Key/Token。
- 没有把 Scripted 测试写成真实 AI 测试。
- 没有声称完成 60 项。
- 没有声称 MSI 已签名或已发布。

## 测试汇总

```text
Multi3：30/30 退出码 0
旧系统：415/415 PASS
```

## 关键状态

```text
COMPLETED：0
PARTIAL：59
BLOCKED：1（M3-053）
真实 AI：未验证
Windows 安装：BLOCKED
正式发布：禁止
```
