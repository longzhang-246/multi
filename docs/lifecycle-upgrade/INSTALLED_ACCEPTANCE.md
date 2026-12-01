# 2.2.76 正式安装验收

日期：2026-12-01

## 安装

- MSI：E:\codex\multi-1.0-release\dist-ui-002-297\Multi-AI-Studio-2.2.76-win-x64.msi
- SHA256：b7b39741a44de274b7c47aab32e71fe69975cd73671233c8a569307d41439516
- msiexec /i：exit 0
- 正式安装版本：2.2.76（覆盖 2.2.73）
- 安装目录：C:\Users\user\AppData\Local\Programs\Multi-AI Studio

## 全量回归

- npm test：415/415 PASS

## 安装版 UI

- Electron 实际启动成功（需清除当前会话的 ELECTRON_RUN_AS_NODE=1）
- 主导航：工作台 / Provider / 设置
- 群工具栏“设计”按钮存在
- 设计资料对话框真实打开，读取项目目标
- 截图：E:\codex\multi-1.0-release\installed-276-ui.png

## 安装包代码真实 L2

- Project：prj_b8c0b6f261e245e2
- Run：orun_24323622535c49c6
- 使用安装目录 dist/src/server.js + 安装目录 runtime/node
- 独立复制数据，不触碰正式项目数据
- 真实 Provider：Codex / DeepSeek / Qwen
- 状态：completed，realAi=true
- 任务：5，Review：9，集成测试 node --test exit 0，Final Review 通过
- 交付：index.html、验收记录.md
- 生命周期：baseline req_f3f45b4fd8dfc858，L2，design PASS，delivery PASS
- 功能核对：JSON/Base64/UUID/时间戳存在；无温度/天气/计算器
