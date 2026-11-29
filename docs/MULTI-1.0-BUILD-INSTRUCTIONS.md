# Multi-AI Studio 1.0 构建与安装说明

## 1. 环境

```text
Node.js 20.x
npm
WiX Toolset 5（wix.exe）
Windows 10/11 x64
Git
```

## 2. 从源码构建

```powershell
cd E:\codex\Multi-AI-Studio-recovery
npm install
npm run build
npm test
powershell -ExecutionPolicy Bypass -File scripts\build-multi-1.0-release.ps1
```

产物：

```text
E:\codex\multi-1.0-release\dist\Multi-AI-Studio-2.0.1-win-x64.msi
E:\codex\multi-1.0-release\dist\build-result.json
```

## 3. 构建源码归档

```powershell
cd E:\codex\Multi-AI-Studio-recovery
git archive --format=zip --output=E:\codex\multi-1.0-release\source\Multi-AI-Studio-1.0-source.zip HEAD
git bundle create E:\codex\multi-1.0-release\source\Multi-AI-Studio-1.0-history.bundle --all
Get-FileHash -Algorithm SHA256 E:\codex\multi-1.0-release\source\Multi-AI-Studio-1.0-source.zip
Get-FileHash -Algorithm SHA256 E:\codex\multi-1.0-release\source\Multi-AI-Studio-1.0-history.bundle
```

## 4. Release Manifest

```powershell
node scripts\create-release-manifest.js 2.0.1 `
  E:\codex\multi-1.0-release\dist\Multi-AI-Studio-2.0.1-win-x64.msi `
  E:\codex\multi-1.0-release\source\Multi-AI-Studio-1.0-source.zip `
  E:\codex\Multi-AI-Studio-recovery\docs\evidence\MULTI-1.0-FINAL-REGRESSION.log `
  ui-1.0-preview index.html CANDIDATE
```

## 5. 安装前保护

```text
备份：C:\Users\user\AppData\Roaming\Multi-AI Studio\studio
不要删除旧版本
不要覆盖正式数据
安装包未签名，Windows 可能提示未知发布者
```

## 6. 安装包独立验证（不覆盖正式安装）

```powershell
msiexec /a E:\codex\multi-1.0-release\dist\Multi-AI-Studio-2.0.1-win-x64.msi /qn TARGETDIR=E:\codex\multi-1.0-release\extract
```

然后运行：

```powershell
node scripts\release-1.0-packaged-smoke.js `
  "E:\codex\multi-1.0-release\extract\LocalApp\Programs\Multi-AI Studio\Multi-AI Studio.exe" `
  "E:\codex\Multi-AI-Studio-recovery\docs\evidence\release-1.0"
```

## 7. 安全

- 不把 API Key、DPAPI 密文、正式用户数据打包。
- 安装包由 BOSS 本人安装。
- 正式发布、回滚正式安装版仍需 BOSS 明确确认。
