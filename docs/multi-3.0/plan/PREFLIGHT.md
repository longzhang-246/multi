# Multi 3.0 开发前预检报告

日期：2026-12-02  
任务：M3-FULL-001  
状态：**PLAN WAITING BOSS APPROVAL**

## 1. 仓库

```text
项目目录：E:\codex\Multi-AI-Studio-recovery
当前分支：feature/lifecycle-upgrade-v1
HEAD：0584e5108d38d4bfee6621ba281d9a38d735550d
新分支指针：feature/multi-3.0（未切换）
基线标签：multi-2.2.85-baseline
```

工作区不干净：

- 3 个已修改证据 JSON
- 未跟踪的审计报告、multi-3.0 文档、若干 scripts

处理：

- 未 stash，未覆盖。
- 新建分支指针和基线标签，保留现场。
- 新分支未 checkout，避免把脏工作区带入开发。

## 2. 备份

```text
E:\codex\backups\multi-3.0-predev-20261202
```

包含：

- installed-config
- Local State
- git-status.txt
- HEAD.txt
- branch.txt

未复制正式 3.0 数据库，因为 3.0 生产数据库尚不存在。

## 3. 2.2.85 基线

```text
版本：2.2.85
HEAD：0584e51
MSI：Multi-AI-Studio-2.2.85-win-x64.msi
MSI SHA256：08a13f27061ee69ed6490a45f358283d1b54cc115f72cdb5b632a3604dd76505
```

功能清单与测试基线：

- 2.2.85 已有测试脚本：`npm test`（build + scripts/test-stable.js）
- **未执行**：当前工作区脏，且尚未获得 BOSS 对 3.0 Plan 的批准；不能在未保护状态下跑 build/测试覆盖 dist。
- 现有测试记录（历史）保留在仓库根目录日志中，未删除。

## 4. 计划

```text
任务数：60
依赖错误：0
拓扑排序：60
关键路径长度：16
Plan hash：ab6a913a4c709b8c3efbbb93e0ffb7a5c71a57ce429f20763312ce3e6b19597b
```

文件：

- `M3_TASK_PLAN.json`
- `M3_TASK_BOARD.md`
- `M3_PLAN_LEDGER.db`（隔离计划账本，不是生产库）
- `PLAN_VALIDATION.log`

## 5. 人员/能力/额度

当前**不能**把任何成员标记为已具备 3.0 开发或审查资格：

- 没有 3.0 能力考试记录（M3-019 尚未实现）。
- 现有 settings 中 agents 列表为空或不可可靠解析，不能证明当前成员权限。
- Codex 历史上出现周额度耗尽；本轮未重新验证额度。
- DeepSeek 当前可执行，但没有 3.0 考试记录。
- Qwen/WorkBuddy 等未验证 3.0 岗位资格。

因此 Plan 中：

```text
owner = 临时候选
reviewer = PENDING_EXAM
approvalStatus = WAITING_BOSS
```

不能按品牌名直接授予开发/审查资格。

## 6. 阻塞条件

在 BOSS 批准前，以下不能开始：

1. 修改生产源码。
2. 创建/迁移正式数据库。
3. 启动 M3-001 及后续开发任务。
4. 给成员授予开发/审查权限。
5. 发布安装包。

必须先解决/批准：

1. BOSS 批准本 Plan 的 hash。
2. 先执行 M3-019（能力考试）或提供已批准的等效考试证据。
3. 建立干净的 3.0 开发工作区。
4. 确认 Codex/DeepSeek/Qwen 的可用额度和 Provider。
5. 允许建立 3.0 生产数据库（当前只有计划账本）。

## 7. 结论

```text
Plan：已建立并校验
任务录入：已入隔离计划账本
人员资格：未验证，禁止授权
生产代码：未修改
正式数据库：未修改
开发：未开始
下一步：BOSS 审批 Plan hash
```
