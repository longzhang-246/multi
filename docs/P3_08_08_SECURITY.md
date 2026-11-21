# P3-08-08 安全审计与边界

## 已保留

- API Token 不在 URL/SSE query/日志；
- WorkspaceGuard/路径边界；
- Git worktree 隔离；
- JobKeeper Windows Job Object；
- ConPTY；
- 审批队列；
- BudgetManager。

## 尚未完成

1. 普通 `runProcess` 仍是 spawn 后 assign Job Object，存在短暂竞态；
2. 未实现 suspended launcher；
3. 未实现低权限 Windows 账户隔离；
4. 未评估/实现 AppContainer 或 VM；
5. 路径检查明确不等于 OS 沙箱。

## 结论

不能把路径检查描述成完整隔离。P3-08 仍保留这些真实安全缺口，未伪装完成。
