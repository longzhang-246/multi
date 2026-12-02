# Multi 3.0.0 Release Candidate 记录

日期：2026-12-02  
状态：**RC，不可发布**

## Release manifest

`docs/multi-3.0/release/Multi-3.0.0.manifest.json`

manifest hash：`7bf34b2c611719e3b23a8befc3c8bb68b892b14e63b0615c990867dc3a3c91c6`

校验结果：`MSI_NOT_SIGNED`、`RELEASE_BLOCKED`，符合当前未签名状态。

## 构建

```text
版本：3.0.0
分支：feature/multi-3.0
构建命令：scripts/build-windows-release.ps1 -AllowRecoverySource
MSI：E:\codex\multi-3.0-release\dist-3.0.0\Multi-3.0.0-win-x64.msi
大小：225,215,168 bytes
SHA-256：26ef71556a3d7981f028bc768a6a207bd8832134187ef4fe075cb40be1a6ba29
```

## 已验证

### 1. MSI 管理解包

```text
adminExit=0
appExists=true
package version=3.0.0
better-sqlite3=present
bundled node=present
```

### 2. 安装包自带 Node 启动 smoke

使用解包后的 `resources/app/runtime/node/node.exe` 启动：

```text
/api/v3/health unauthorized=401
/api/v3/health authorized=200
health.ok=true
audit.ok=true
version=3.0.0
```

### 3. 全回归

```text
tests=415
pass=415
fail=0
```

## 未完成，禁止发布

1. **MSI 未签名**：`Get-AuthenticodeSignature = NotSigned`。
2. 未做真实 per-user 安装/卸载。
3. 未做 2.2.85 → 3.0.0 升级。
4. 未做升级失败回滚。
5. 未做自动更新。
6. 未做真实 AI Provider 端到端（只验证 Scripted Provider）。
7. 未做 60 项任务的逐项最终验收。
8. 未推送/发布到任何更新渠道。

## 结论

```text
安装包：已构建
内置运行：通过
全回归：通过
签名：未通过
安装/升级/回滚：未验证
正式发布：禁止
```
