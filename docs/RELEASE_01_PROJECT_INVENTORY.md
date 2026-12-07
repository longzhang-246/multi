# RELEASE-01 工程盘点

盘点日期 2026-11-24（北京时间）。源码根目录为 E:\codex 下的 Multi-AI-Dev-Console / Multi-AI-Studio 系列。Git 显示这些目录共享同一仓库，19 个原工作树。UI-05 基线 `5c80556`，main `db227ca`。

| 模块 | 验收提交 | 盘点时是否在 UI-05 祖先链 | 验收记录 |
| --- | --- | --- | --- |
| T001 | 3dbed07（含 2af8761） | 是 | V1.2_FINAL_UNIFIED_REPORT |
| T002 | 0b9e3e1 | 是 | V1.2_T002_FINAL_PREFLIGHT_REPORT |
| T003 | 5e58be6 | 是 | V1.2_T003_CONTEXT_AUTO_CONTINUATION_REPORT |
| T004 | fda51fb | 是 | V1.2_T004_ENGINEERING_RULES_CENTER_REPORT |
| T005 | 3165ba8 | 是 | V1.2_T005_RULES_EXECUTION_CLOSURE_REPORT |
| T006 | 8cb6939 | 部分。d670908 已进入，后续五个提交只在 T006 支线 | V1.2_T006_FINAL_CLOSURE_REPORT、V1.2_T006_P1_01_STATE_CLOSE_REPORT |
| UI-01 至 UI-05 | 903497b → 85b9d27 → db5afcf → 11b902a → 5c80556 | 是，按顺序 | UI_01_FINAL_INTERACTION_REPORT、UI_02_FINAL_CHECK_REPORT、UI_03_AI_WORKSPACE_REPORT、UI_04_ENGINEERING_CENTER_REPORT、UI_05_FINAL_CLOSURE_REPORT |

原工作树有三处非空状态。Multi-AI-Dev-Console 6 项，Multi-AI-Dev-Console-v1-final-integration 2 项，Multi-AI-Dev-Console-v11 3 项。其他工作树 CLEAN。发行输入使用 Git 提交，原工作树未作修改。

## 运行结构和交付差距

- `src/server.ts`、`src/supervisor-main.ts` 与 `desktop/` 是后端、进程入口和 Electron 主程序。Provider 适配器在 `src/core/providers/`，Agent 权限、Scheduler、Orchestrator 和 Worker 使用现有实现。
- 状态、设置、计划、规则、审批和用量由本地文件存储。仓库没有 Prisma Schema、SQL Migration 或业务数据库连接。设置有 schemaVersion，已有文件由对应加载器读取和归一化，首次启动由应用初始化。
- `package.json` 与 npm 锁文件锁定 Electron 33.4.11、TypeScript 5.6.3，开发版本字段原为 0.1.0。已有 build、test、ui03:test、ui04:test、ui05:test、restart:test 等脚本。初始没有 `ui05` 别名或 Windows 正式安装配置。
- 盘点时的发行阻断项是 T006 预算阻断和审批修订未整合、缺少安装程序、Supervisor 默认在应用目录写数据以及安装环境的 Node/Git 依赖。费用审批未授予，真实 Provider 验收状态 NOT_RUN。早期 T004/T005 和 T006 P1-01 报告含 PARTIAL 记录，分别对照后续规则继承、审批和预算终态提交及整合回归核验，保留历史证据。
- T006 与 UI-05 均改过预算、审批和租约。合并只在 `orchestration-lease.ts` 产生文本冲突。合并提交保留 T006 的立即回收行为和 UI-05 的 ESRCH 检查，预算状态归一化按 Run 限定，避免串改同项目其他运行。两套测试均保留。
