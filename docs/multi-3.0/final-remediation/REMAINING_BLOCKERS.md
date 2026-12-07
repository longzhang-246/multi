# 剩余缺陷与阻塞（c9a660c）

## PARTIAL

| 项 | 文件 | 缺口 | 建议 |
|---|---|---|---|
| P1-01 网络沙箱 | `test-plugin.test.ts`、`native/plugin-sandbox/Launcher.cs` | 网络连接仍为 ETIMEDOUT，非明确 ACCESS_DENIED；已标 UNPROVEN，不判 PASS | 隔离 VM/内核审计验证 |
| P1-02 插件 Worktree | `plugin-gate.ts`、`project-modes.ts` | 写范围/审批/currentHash/新项目禁改/`modify`/`branch-create` 已接；插件执行仍在原项目根，未走独立 Worktree | 统一 ProjectModeService.workspaceRoot，所有插件写/ Git 在 worktree 执行后由 BOSS 受控合并 |
| P1-02 非插件写入口 | Multi3 外部/旧编排 | 旧 2.x orchestrator/agent-runtime 的文件写入未全部经过 Multi3 门禁 | 若要接管旧项目，统一接入 FileGuard/ProjectMode；未接前不得宣称全覆盖 |
| P1-08 MCP 产品接入 | `mcp.ts` | 权限、SSRF、DNS pin、redirect、未声明权限拒绝已测试；未接产品调度，默认禁用 | 只有统一门禁/会话/幂等恢复全部通过才开放 |

## BLOCKED（外部）

| 项 | 提供者 | 验证 |
|---|---|---|
| 真实 AI 联考/A-B-C | BOSS：付费 Provider 凭据、额度、模型 | 安全配置注入，真实调用，记录 usage/费用 |
| Windows 安装/升级/回滚 | BOSS/运维：隔离 VM/快照 | VM 内安装、升级、回滚、数据保留 |
| 网络沙箱明确拒绝 | BOSS/安全：隔离 VM/内核审计 | 复现 ACCESS_DENIED，区分 TIMEOUT/CRASH |
| 正式 2.2.85 迁移 | BOSS：隔离数据库副本 | 迁移副本，核对项目/消息/事件/usage/review |
| MSI 签名/发布 | BOSS：证书、发布批准 | 签名、安装、升级、回滚 |
| GPT/BOSS 验收 | GPT/BOSS | 独立复审、最终签字 |

## 禁止

```text
不改正式 2.2.85/数据库/配置
不调用未授权付费 Provider
不合并 main
不发布 MSI
不删失败日志
不把 TIMEOUT 写成 ACCESS_DENIED
不把 PARTIAL/BLOCKED 写成 COMPLETED
```
