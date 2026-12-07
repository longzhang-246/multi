# Auto Runner 隔离审计（e957158）

## 已实现

```text
每个任务独立 Git Worktree：<tmp>/m3-auto-worktrees/<runId>
命令、verify、文件快照均在 Worktree
原项目不做 reset/stash/清理
无 Git 的 existing 项目：AUTO_RUNNER_WORKTREE_REQUIRED，停止执行
new 项目：自动 git init + baseline commit
成功：保留 Worktree 供 BOSS 审阅，不自动合并
失败/超时/取消：清理当前任务 Worktree
进程：stdout/stderr 收集；exit 记录；close 后才完成；超时/取消 taskkill /T /F
并行：任务 A/B 独立 Worktree
```

## 真实测试

```text
任务修改 out.txt → 原项目无 out.txt
任务失败 exit 3 → 原项目不变
无变化 exit 0 → AUTO_RUNNER_NO_FILE_CHANGES
超时 → AUTO_RUNNER_TIMEOUT，Worktree 删除
取消 → AUTO_RUNNER_ABORTED
A/B 并行 → 2 个不同 Worktree，原项目无 out2.txt
用户未提交文件 → 保留
```

## 未证明

```text
父进程被 SIGKILL 后子进程树是否必然清理：UNPROVEN（需要 Windows Job Object / 隔离 VM 验证）
跨进程崩溃恢复：UNPROVEN
BOSS 合并流程：未实现，禁止自动合并
```

未把 UNPROVEN 写成 PASS。
