# 安全与隔离设计

> 核心假设：**模型输出、被测项目代码、npm 包脚本都不可信。**
> V1 的目标不是“绝对安全”，而是把风险限制在可审计、可恢复、需要人工批准的边界内。

## 1. 威胁模型

| 威胁 | 例子 | 影响 |
| --- | --- | --- |
| 恶意模型输出 | 删除 `C:\Users`、读取 SSH Key | 本机数据损坏/泄露 |
| 不可信仓库代码 | `npm install` 执行 postinstall | 任意代码执行 |
| 路径穿越 | `../../.ssh/id_rsa` | 越界读写 |
| 命令注入 | 文件名含 `; rm -rf` | 执行任意命令 |
| Secrets 泄露 | 把 API Key 写进日志/代码 | 费用/账号风险 |
| 供应链 | 安装恶意依赖 | 持久化后门 |
| 并发覆盖 | 两个 Agent 改同一文件 | 丢失修改 |
| 无限循环 | 修不好一直重试 | 额度耗尽 |
| Git 破坏 | reset --hard 覆盖用户工作 | 代码丢失 |

## 2. 信任边界

```
不可信：
  - 模型生成的文本/命令/文件内容
  - 被测项目的源码与依赖脚本
  - 外部 API 响应

受控：
  - Control Plane（唯一状态写者）
  - Workspace Manager（路径/声明校验）
  - Tool Execution（命令白名单）
  - Test Runner（独立验收）

可信（但仍需最小权限）：
  - 用户人工审批
  - 应用安装目录
```

## 3. 工作区隔离

### 3.1 路径规则

所有文件操作必须：

1. `path.resolve(workspaceRoot, relative)`
2. 必须等于 workspaceRoot 或以 `workspaceRoot + sep` 开头；
3. 拒绝绝对路径、`..`、UNC、设备路径；
4. Windows 下检查 8.3 短路径、junction/symlink：
   - 写入前 `realpath` 父目录，重新做前缀校验；
   - 不允许通过 symlink 逃逸。

### 3.2 Git worktree

- 一个任务一个 worktree；
- Worker 不允许 `git checkout` 到别的分支/worktree；
- 不允许 `git worktree remove` 别人的工作区；
- 合并只由 Integrator 在 integration worktree 执行；
- 起始分支固定 base commit，避免“最新 main”漂移。

### 3.3 文件声明

- 任务创建时声明 `fileClaims`；
- 未声明文件被修改 → 验收失败；
- 两个 Running 任务不得声明同一文件；
- 测试文件默认受保护：Worker 不得修改验收测试（除非任务明确允许且进入 Review）。

## 4. 命令执行

### 4.1 V1 白名单

只允许以下前缀（参数由控制平面构造，不经过 shell）：

- `node --test ...`
- `npm test` / `npm run test`
- `npx tsc --noEmit`（如项目有 TS）
- `git status` / `git diff` / `git log` / `git add` / `git commit`（仅控制平面内部）
- 明确注册的 build/test 命令

禁止：

- `cmd.exe /c`、`powershell -Command`、`bash -c` 动态拼接；
- `rm -rf`、`del /s`、`format`、`diskpart`、`shutdown`；
- `curl | bash`、`Invoke-Expression`；
- 修改系统目录、注册表、服务、计划任务；
- 连接生产数据库/生产 API；
- `git push`、发布、删除远程分支。

### 4.2 危险操作审批

命中以下模式必须创建 `Approvals(status=pending)` 并阻塞任务：

- 删除/覆盖工作区之外的文件；
- 访问 `C:\Windows`、`C:\Program Files`、用户主目录敏感路径；
- 网络下载并执行；
- 数据库连接串/生产域名；
- 发布/部署/`git push`；
- 修改全局配置/注册表/服务。

V1 原型：危险命令检测 → `Blocked` + `Approvals` 记录；Dashboard 显示待审批。**不实现自动批准**。

### 4.3 超时与输出

- 默认命令超时 120 秒；
- stdout/stderr 各限制 2 MB，超出截断并标注；
- 进程树超时强杀：Windows `taskkill /PID <pid> /T /F`；
- 不允许后台常驻进程（V1）。

## 5. 进程隔离

### 5.1 当前可用

- Codex CLI 自带 `--sandbox workspace-write`；
- 控制平面为每个 Agent 使用独立 worktree；
- Test Runner 用 `spawn` + `shell:false` + 白名单；
- 工作区路径固定。

### 5.2 目标增强

- Windows Job Object 限制子进程 CPU/内存/子进程数；
- 低权限令牌（去除管理员权限）；
- 每任务独立临时目录；
- Docker/WSL 容器执行不可信构建（当前 Docker Desktop 守护进程未启动，未实测）；
- 网络出口白名单（Provider API 除外）。

### 5.3 当前限制（必须如实告知）

- 没有 OS 级文件系统沙箱来阻止 `node` 测试脚本访问工作区外文件；
- 路径校验只能约束控制平面自己的工具，不能约束被测代码/恶意依赖；
- 因此 V1 **不应在含有敏感数据的机器上对不可信仓库执行任意测试**；
- 运行前应使用专用测试机/容器；本轮原型只对自建 fixture 运行。

## 6. Secrets

- API Key 只从环境变量读取；
- 不写入 `data/state.json`、`events.jsonl`、Git、Dashboard；
- 日志写入前脱敏：`sk-...`、`Authorization`、`Bearer ...`；
- 子进程环境变量白名单，不继承完整环境；
- 不使用/复制 Codex `auth.json`；
- `.env` 加入 `.gitignore`。

## 7. Git 安全

- 禁止 `git reset --hard` 作用于用户原仓库；
- 禁止删除用户分支；
- 所有工作区从固定 base commit 创建；
- 合并前检查工作区干净；
- 冲突时停止，交人工，不 `--force`；
- 不自动 push。

## 8. 审批记录

```json
{
  "id": "ap-...",
  "taskId": "t-...",
  "action": "run_command",
  "risk": "high",
  "status": "pending",
  "requestedAt": "...",
  "payload": { "command": "...", "cwd": "..." }
}
```

审批通过后才能继续；拒绝则任务 Blocked/Failed。审批记录不可篡改（追加事件）。

## 9. 审计

- 所有 Agent 命令、文件变更、测试、审批写入 Events；
- 每个 Run 有独立日志；
- Dashboard 展示真实日志，不隐藏失败；
- 支持导出证据包 `runs/<runId>/`。

## 10. 事件响应

发现越界/恶意行为：

1. 立即取消所有任务；
2. 杀进程树；
3. 保留 worktree 与日志，不清理；
4. 标记项目/Provider 不可信；
5. 人工检查网络/凭据；
6. 轮换可能泄露的 Key。

## 11. V1 安全验收

- 路径 `../../x` 被拒绝；
- 未声明文件写入被拒绝；
- 危险命令被拦截并创建 Approval；
- 日志不含 Key；
- 两个 Agent 不共享 worktree；
- 超时进程被杀死；
- 测试失败不会被标记 Completed。
