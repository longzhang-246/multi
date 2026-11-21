# 文件系统与进程权限隔离（P2-05 安全补强）

> 结论：已实现**普通用户强制、工作目录边界、受保护路径、敏感环境清理、Job/ConPTY 进程监管**。
> 未实现完整的 OS 文件沙箱：当前进程是 Medium 完整性、Administrators 组 deny-only，未绕过 UAC 创建低权限账户，也没有把 Agent 放进 VM/AppContainer。不能把命令白名单冒充成文件沙箱。

## 1. 当前实际权限

在本机实测：

```text
Mandatory Label\Medium Mandatory Level
BUILTIN\Administrators  Group used for deny only
net session -> exit 2（非提升）
```

因此 Agent 默认不是管理员。

实现：

- `src/core/security/elevation.ts`：检测 High/System Mandatory Label；
- `runProcess`：默认拒绝在提升权限进程中执行 Agent 命令（`exit 126`）；
- `ConPtyHost`：检查 `TokenElevation`，提升权限时拒绝启动 shell（exit 3）；
- 新终端 shell 使用 `buildSafeEnv`，不继承 `DEEPSEEK_API_KEY` 等业务凭据。

## 2. 工作目录边界

`src/core/workspace-guard.ts`：

- 规范化绝对路径；
- 拒绝 `..` 越界、不同盘符、大小写变体；
- 拒绝 `protectedPaths`（例如其他项目、生产数据库目录）；
- 通过 `realpath` 检查符号链接逃逸；
- `VisualSessionManager.create` 在启动 ConPTY 前校验 `cwd`；
- `TerminalCommandPolicy` 拒绝包含受保护路径的命令；
- `MDC_PROTECTED_PATHS` 用 `;` 配置受保护根。

测试：

- `tests/security-p2.test.ts` 覆盖 inside/outside/protected、环境 Key 清理；
- 批准策略测试覆盖终端 `cd ..` 触发审批。

## 3. 低权限账户 / AppContainer / VM 评估

### 低权限 Windows 账户

优点：真正隔离文件 ACL、注册表、其他项目。

限制：

- 当前进程非提升，无法静默创建本地用户；
- 需要管理员一次性 provisioning，且需要凭据管理；
- 新账户需对 workspace 授予读写 ACL，同时拒绝其他项目；
- 不能把密码写入日志/配置。

结论：**不在本轮静默创建用户**。提供部署脚本/管理员步骤是下一步，不应绕过 UAC。

### AppContainer

优点：Windows 原生低权限容器，可按 capability 授权 workspace。

限制：

- 需要创建 AppContainer profile 和 ACL；
- 许多开发工具（Git/Node/Codex）对 AppContainer 支持不完整；
- 需要逐项验证工具链，不能声称已完成。

### Windows Sandbox / Hyper-V VM

优点：真正隔离文件系统、账号、数据库连接；适合不可信代码。

限制：

- Windows Sandbox 单实例，不能并行多 Agent；
- Hyper-V/RDS 需要额外基础设施；
- 与 C3 隔离桌面方向一致，不属于当前 C1/C2。

## 4. 现在的真实安全边界

已阻止：

- Agent 默认以管理员/提升权限运行；
- 控制平面主动把 cwd 设到 workspace 外；
- 终端命令中的绝对路径、`..`、`cd`、重定向、管道；
- 受保护项目路径出现在命令中；
- 敏感环境变量进入新的 shell；
- 终端/命令进程逃离 Job Object（ConPTY 为 suspended 创建；命令为 assign 后监管）。

仍未阻止：

- 同一 Windows 用户对用户目录下其他文件的读取（`node relative.js` 可读）；
- 通过已有脚本/工具间接访问网络或数据库；
- 命令路径的 assign 竞态（`runProcess` 仍是 spawn 后 assign；ConPTY 已消除）。

因此：**当前是“受控开发环境”，不是“不可信代码安全沙箱”**。真正的文件隔离需要低权限账户/AppContainer/VM，并在其中重新验证 Node/Git/Codex。

## 5. 验收证据

- `tests/security-p2.test.ts`
- `tests/auth.test.ts`
- `tests/jobkeeper.test.ts`
- `tools/ConPtyHost/ConPtyHost.cs`
- `docs/evidence/unit-tests-p2v2.txt`
