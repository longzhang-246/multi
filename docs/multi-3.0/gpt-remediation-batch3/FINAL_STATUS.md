# Multi 3.0 最终任务核销账本（截至 a586053）

## 基线

```text
分支：feature/multi-3.0
HEAD：a586053
Multi3：73/73 PASS
完整 npm test：413/413 PASS
六页点击 E2E：PASS（24 项断言）
正式 2.2.85：未修改
主分支：未合并
MSI：未发布
```

## 当前源码归档

```text
EVIDENCE_FINAL/SOURCE_a586053.zip
```

旧提交的 SOURCE_7bcc8eaa.zip / SOURCE_a6bfb902.zip 已移除，避免误把历史源码当当前源码。

## TESTED

| 能力 | 证据 |
|---|---|
| 六对象状态机/历史/一致性 | Multi3 tests |
| Worker 并发/超时/重试/Lease 恢复 | settings-runtime / tasks / auto-recovery |
| Budget 原子预留/未知费用/暂停/清理 | budget / runtime-budget |
| Token/模型价格结算 | pricing |
| 运行时凭证绑定 | runtime-identity |
| Context resolve/resume 执行 | continuity / continuation-execute |
| 插件独立进程/崩溃/超时 | plugin-host |
| 插件包+依赖哈希考试 | plugin-exams |
| AI+插件联考框架 | agent-plugin-exams（Scripted） |
| File/Git/Test 插件 | file-plugin / git-plugin / test-plugin |
| 插件门禁/Worker fencing | plugins.test |
| Windows AppContainer/Job Object 探针 | test-plugin |
| 插件候选/确认/执行 | plugins.test HTTP |
| 插件费用预留/结算 | plugins.test（预算 1 拒绝，100 放行，settle=5） |
| 插件安装/考试/停用/撤销/权限/卸载 UI | ui-click-e2e |
| 插件卸载 FK 顺序修复 | ui-click-e2e + npm test |
| 项目接管模式/基线/范围/漂移/回滚 | project-modes |
| 成员领取/完成 | plugins.test HTTP |
| 审查指派/开始/提交 | plugins.test HTTP |
| 返工请求/Plan/findings | plugins.test HTTP |
| 返工 activate/旧 Plan SUPERSEDED | rework-activate.test |
| 交付验证 + BOSS 签收 | delivery-flow.test |
| 交付验证点击 + 签收点击 | ui-click-e2e |
| 成员领取点击 | ui-click-e2e（claim→RUNNING） |
| 独立审查点击 | ui-click-e2e（assign→start→APPROVED） |
| Auto Runner 成功/失败/CLI | auto-runner.test + CLI smoke |
| R9/R11 并行（OS-heavy 自串行） | 6/6 direct + full npm test |
| MCP 参数/会话/发现/重试/ID/健康/断线重放 | mcp.test |
| 迁移 projects/agents/tasks/runs/tests/reviews/messages/usage/events + 去重 | migrate.test |
| 项目回滚 API | project-modes + API |

## BLOCKED（外部条件）

| 项 | 原因 |
|---|---|
| 真实 AI 联考 | 无付费 Provider 凭据/额度 |
| A/B/C 真实项目 | 同上 |
| Provider 密码学模型身份 | Provider 无签名证明 |
| Windows 正式安装/升级/回滚 | 无隔离 VM |
| MSI 正式签名/发布 | 无可信证书 + BOSS 批准 |
| GPT 独立验收/BOSS 最终批准 | 外部角色 |
| 正式 2.2.85 数据迁移 | 无隔离副本；禁止改正式数据 |

## 结论

```text
本地可执行功能项：已闭环
产品整体：未完成（外部验收缺失）
外部阻塞：BLOCKED
正式发布：禁止
```
