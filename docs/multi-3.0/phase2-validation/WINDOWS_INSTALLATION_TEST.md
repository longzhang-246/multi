# T10 Windows 安装、升级、卸载和回滚测试

日期：2026-12-02  
状态：**BLOCKED（无隔离 Windows 环境）**

## 已有材料

```text
MSI：E:\codex\multi-3.0-release\dist-3.0.0\Multi-3.0.0-win-x64.msi
SHA-256：26ef71556a3d7981f028bc768a6a207bd8832134187ef4fe075cb40be1a6ba29
大小：225,215,168 bytes
签名：NotSigned
```

## 已做（不安装到正式环境）

```text
dry-run exit=0
```

原始日志：`logs/windows-install-dryrun.log`


1. `msiexec /a` 管理解包成功。
2. 解包后的 `resources/app` 版本为 3.0.0。
3. 包含 `better-sqlite3` 和内置 Node。
4. 使用解包后的 `runtime/node/node.exe` 启动，`/api/v3/health` 返回 200。
5. 3.0.0 全回归 415/415。

证据：

```text
docs/multi-3.0/evidence/msi-3.0.0-smoke.log
docs/multi-3.0/evidence/release-415-regression.log
```

## 未做

| 项 | 状态 | 原因 |
|---|---|---|
| 全新安装 3.0 | NOT_RUN | 未授权在正式机安装 |
| per-user 安装 | NOT_RUN | 会覆盖正式 2.2.85 |
| 安装目录权限 | NOT_RUN | 需隔离用户 |
| 软件启动（安装后） | NOT_RUN | 同上 |
| SQLite 初始化（安装后） | 仅解包 smoke | 未走真实安装 |
| MSI 卸载 | NOT_RUN | 同上 |
| 2.2.85→3.0 升级 | NOT_RUN | 需隔离环境 |
| 升级失败回滚 | NOT_RUN | 需隔离环境 |
| 用户数据保留 | NOT_RUN | 需隔离环境 |
| 卸载残留检查 | NOT_RUN | 需隔离环境 |

## 为什么不能现在做

当前机器已安装正式 2.2.85。直接安装 3.0.0 会覆盖正式安装，违反安全边界。  
本轮没有可用隔离 Windows VM。

## 需要的环境

```text
- 独立 Windows 用户或 VM
- 允许安装 2.2.85 和 3.0.0
- 允许卸载/重装
- 允许检查 LocalAppData 与注册表
```

## 结论

```text
MSI 构建/解包/内置运行：PASS
真实安装/升级/卸载/回滚：BLOCKED
不能宣称 Windows 安装升级可靠
```
