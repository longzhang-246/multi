# P3-09-01 普通命令 suspended launcher（真实 Windows）

## 实现

- `tools/SuspendedLauncher/SuspendedLauncher.cs`
- `tools/SuspendedLauncher.exe`
- `src/core/exec.ts` 优先使用 `SuspendedLauncher.exe`
- 启动流程：
  1. `CreateProcessW(..., CREATE_SUSPENDED)`
  2. `CreateJobObject` + `KILL_ON_JOB_CLOSE`
  3. `AssignProcessToJobObject`
  4. 只有 assign 成功才 `ResumeThread`
  5. 失败 `TerminateProcess`，返回 126
- stdout/stderr/stdin 继承（`STARTF_USESTDHANDLES`）
- 退出码透传子进程
- ConPTY 使用现有 ConPtyHost，不改动

## 真实 Windows 测试

`tests/suspended-launcher.test.ts`：

- `SuspendedLauncher.exe` 存在；
- 普通 node 命令输出 `LAUNCHER_OK`，exit 0；
- `supervised=true`；
- 超时脚本派生子进程；
- launcher 超时后子进程被 Job 清理，无孤儿。

```text
2 pass
```

## 限制

- launcher 为 .NET Framework 4.0 编译，未做签名；
- 未做管理员权限下真实 UAC 场景（不绕过 UAC）；
- 低权限账户/AppContainer 仍未实现。
