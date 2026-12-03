# Multi 3.0 最终任务核销账本（截至 ca5b439）

## 基线

```text
分支：feature/multi-3.0
HEAD：ca5b439
Multi3：69/69 PASS
旧系统：437/437 PASS（串行）
正式 2.2.85：未修改
主分支：未合并
MSI：未发布
```

## TESTED

| 能力 | 证据 |
|---|---|
| 六对象状态机/历史/一致性 | Multi3 tests |
| Worker 并发/超时/重试/Lease 恢复 | settings-runtime / tasks / auto-recovery |
| Budget 原子预留/未知费用/暂停/清理 | budget / runtime-budget |
| Token/模型价格结算 | pricing |
| 运行时凭证绑定 | runtime-identity |
| 上下文 resolve/resume 执行 | continuity / continuation-execute |
| 插件独立进程/崩溃/超时 | plugin-host |
| 插件包+依赖哈希考试 | plugin-exams |
| AI+插件联考框架 | agent-plugin-exams（Scripted） |
| File/Git/Test 插件 | file-plugin / git-plugin / test-plugin |
| 插件门禁/Worker fencing | plugins.test |
| Windows AppContainer/Job Object 探针 | test-plugin |
| 插件候选/确认/执行 | plugins.test HTTP |
| 项目接管模式/基线/范围/漂移/回滚 | project-modes |
| 成员领取/完成 | plugins.test HTTP |
| 审查指派/开始/提交 | plugins.test HTTP |
| 返工请求/Plan/findings 生成 | plugins.test HTTP |
| MCP 参数/会话/发现/重试/ID/健康/断线重放 | mcp.test |
| 迁移 projects/agents/tasks/runs/tests/reviews/messages/usage/events + source_hash 去重 | migrate.test |

## IMPLEMENTED（尚无完整专项验收）

| 能力 | 缺口 |
|---|---|
| 返工 Plan 审批/激活 | HTTP activate 未闭环 |
| 项目回滚 API | HTTP 专项缺失 |
| 插件权限/卸载路由 | 专项断言因联考重建复杂暂缺 |
| 插件声明费用累计 | 无预算扣减 |
| 插件管理 UI | 无浏览器点击专项 |
| MCP 完整会话恢复 | 仅重初始化+重放 |

## BLOCKED（外部条件）

| 项 | 原因 |
|---|---|
| 真实 AI 联考 | 无付费 Provider 凭据/额度 |
| A/B/C 真实项目 | 同上 |
| Provider 密码学模型身份 | Provider 无签名证明 |
| Windows 正式安装/升级/回滚 | 无隔离 VM |
| MSI 正式签名/发布 | 无可信证书 + BOSS 批准 |
| GPT 独立验收/BOSS 最终批准 | 外部角色 |

## NOT_STARTED

- Auto Runner 真实 CLI 主循环
- R9/R11 并行隔离根因
- 返工/交付/验收 UI 点击链
- 正式 2.2.85 隔离副本迁移

## 结论

```text
产品整体：未完成
外部阻塞：BLOCKED
正式发布：禁止
```
