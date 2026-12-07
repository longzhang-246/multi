# 剩余缺陷与外部阻塞（e957158）

## PARTIAL / UNPROVEN

| 项 | 状态 | 缺口 | 下一步 |
|---|---|---|---|
| P1-01 网络沙箱 | UNPROVEN | 连接为 ETIMEDOUT，不是明确 ACCESS_DENIED | 隔离 Windows VM + 内核审计 |
| P1-02 旧 2.x 写入 | PARTIAL | Multi3 入口已统一 Worktree；旧 agent-runtime/worker-main/workspace/server 未接 Multi3 门禁 | 在 Multi3 模式明确禁止旧入口，或全部接入 ProjectModeService |
| P1-04 父进程崩溃 | UNPROVEN | 父进程 SIGKILL 后是否无遗留进程未在 VM 验证 | Windows Job Object / VM 进程树审计 |
| P1-08 MCP 产品接入 | PARTIAL | 运行时默认禁用，未接调度；IPv4-mapped 已拒绝 | 达到安全标准后再接，当前保持禁用 |

## BLOCKED（外部）

| 项 | 需要 | 提供者 |
|---|---|---|
| 真实 AI 联考/A-B-C | 付费 Provider 凭据/额度 | BOSS |
| Windows 安装/升级/回滚 | 隔离 VM/快照 | BOSS/运维 |
| 网络沙箱明确拒绝 | VM/内核审计 | BOSS/安全 |
| 正式 2.2.85 迁移 | 隔离数据库副本 | BOSS |
| MSI 签名/发布 | 证书/批准 | BOSS |
| GPT/BOSS 验收 | 复审与签字 | GPT/BOSS |

## 禁止

```text
不改正式 2.2.85/数据库/配置
未授权不调用付费 Provider
不合并 main
不发布 MSI
不删失败日志
不把 Scripted 写成真实 AI
不把 TIMEOUT 写成 ACCESS_DENIED
不把 PARTIAL/UNPROVEN 写成 COMPLETED
```
