# Multi 3.0 MSI 构建与安装

> 内部测试版，未签名。适用于当前用户，安装到 `%LOCALAPPDATA%\Programs\Multi 3.0`。

## 安装

```text
双击 Multi-3.0-Setup-3.0.0-internal.msi
或
msiexec /i Multi-3.0-Setup-3.0.0-internal.msi
```

安装后桌面和开始菜单出现 **Multi 3.0**。

## 构建

前置：

```text
Node.js 20
WiX Toolset 5（wix.exe）
Electron 33（node_modules/electron/dist）
```

桌面 staging 需要包含：

```text
dashboard/
dist/
native/
tools/
node_modules/（生产依赖）
package.json
package-lock.json
desktop-shell/
runtime/electron/
runtime/node.exe
launch-multi3.vbs
start-multi3.cmd
multi.ico
```

生成 MSI：

```powershell
powershell -ExecutionPolicy Bypass -File installer\build-msi.ps1 `
  -StageDir "D:\...\multi-3.0-desktop-staging" `
  -Output "D:\...\Multi-3.0-Setup-3.0.0-internal.msi"
```

## 校验

```text
SHA-256：92A29F11CCE3E8D32D3D48E5B60F9D8D71A6E495ED7D83B5F8E412C9134E4D77
大小：138333710 字节
```

## 说明

```text
未签名
perUser 安装，无需管理员
不包含 Provider Key 或用户 data
安装/升级不覆盖已有 data 目录
卸载不会主动删除 data 目录
```
