# 剩余缺陷与外部阻塞

## A. PARTIAL（本地，仍不能称完成）

| 项 | 文件/位置 | 具体缺口 | 修复建议 |
|---|---|---|---|
| P1-01 网络沙箱 | `tests/multi3/test-plugin.test.ts`、`native/plugin-sandbox/Launcher.cs` | 连接宿主 listener 返回 ETIMEDOUT，不是明确 EPERM/EACCES；TIMEOUT 已不判 PASS，标 UNPROVEN | 在隔离 Windows VM 用 ETW/内核审计或带网络能力开关的 AppContainer 验证明确拒绝；不要把超时当通过 |
| P1-02 Worktree/写入口 | `project-modes.ts`、`plugin-gate.ts` | 插件文件/Git 写与签名审批已接；Git Worktree 隔离和所有非插件写入口未全覆盖 | 为 modify 模式创建独立 worktree，所有写入口统一经 ProjectModeService；补 diff/merge/rollback 对 worktree 的测试 |
| P1-04 Worktree | `auto-runner.ts` | 按项目根执行、文件证据、verify、进程树清理已接；无 Git Worktree 隔离 | AutoRunner 在任务 worktree 执行，完成后提交/合并；补跨任务污染测试 |
| P1-08 MCP 接入 | `mcp.ts` | SSRF/DNS/redirect/权限/参数/会话已加固；未接产品调度，保持禁用 | 只有在统一门禁、权限中心、SSRF、本地/私网白名单、幂等恢复全部通过后才开放 |

## B. BLOCKED（外部，需 BOSS 提供）

| 项 | 需要什么 | 由谁提供 | 提供后如何验证 |
|---|---|---|---|
| 真实 AI 联考/A-B-C 项目 | 付费 Provider 凭据、模型/Endpoint、费用上限 | BOSS | 通过安全配置注入（不写代码/Git/日志）；跑真实联考、A/B/C 项目、记录 usage/费用/失败 |
| Windows 正式安装/升级/回滚 | 隔离 Windows VM/快照 | BOSS/运维 | 在 VM 安装、升级、回滚；验证数据保留、旧版本回滚、无正式库修改 |
| 网络沙箱明确拒绝 | 隔离 VM 或内核审计环境 | BOSS/安全 | 在 VM 复现文件/网络/子进程拒绝，区分 ACCESS_DENIED/TIMEOUT/CRASH/UNKNOWN |
| 正式 2.2.85 数据迁移 | 2.2.85 数据库隔离副本 | BOSS | 复制副本迁移，核对项目/消息/事件/usage/review 数量和哈希；不改正式库 |
| 代码签名/MSI | 可信代码签名证书、发布批准 | BOSS/发布负责人 | 签名、校验证书链、安装/升级/回滚；未批准不发布 |
| GPT 独立复审 | 本交付包 | GPT | 按报告/证据/源码独立复核，出具 P0/P1 结论 |
| BOSS 最终验收 | 验收环境与批准 | BOSS | 按三道关口签字；未签字不合并 main |

## C. 不得伪造

- 不得用 Scripted 冒充真实 AI。
- 不得把 TIMEOUT 写成网络隔离通过。
- 不得把 fixture 迁移写成正式 2.2.85 迁移。
- 不得把 PARTIAL/BLOCKED 改写成 COMPLETED。
- 不得将 API Key 写入代码、Git、日志或普通报告。
