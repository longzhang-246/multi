# MULTI-UI-REDESIGN-002 — 2.2.1 安装报告

## 交付

- 版本：2.2.1
- 安装包：E:\codex\multi-1.0-release\dist-ui-002-221\Multi-AI-Studio-2.2.1-win-x64.msi
- SHA256：cb41b5519c1e71191a372c9e456a9ccbe01cfea5207b7abf708287764a77e6f0
- 安装目录：C:\Users\user\AppData\Local\Programs\Multi-AI Studio
- 桌面快捷方式：C:\Users\user\Desktop\Multi.lnk
- 签名：NotSigned

## 修复

- 项目列表头像改为项目首字色块，不再出现空白白块。
- 主窗口尺寸限制在屏幕工作区内，避免页面左侧被裁切。
- /api/health 返回真实 appVersion。
- 发布中心显示“当前安装版本 2.2.1”，不再只有“还没有发布构建”。

## 验证

- 安装退出码：0
- 安装版 package.json：2.2.1
- 实际 /api/health：2.2.1
- 窗口边界：1440x920，位于 2560x1392 工作区内，完全可见
- 完整回归：见 MULTI-UI-002-221-FINAL-REGRESSION.log
- 正式数据备份：E:\codex\multi-1.0-release\backup-before-2.2.0-20261129-170111

