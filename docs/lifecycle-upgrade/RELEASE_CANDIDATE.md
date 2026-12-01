# 2.2.75 候选包验证（最终候选）

日期：2026-12-01

## 回归

- npm test：415/415 PASS
- 覆盖 UI-05 7/7、final-closure 5/5、handoff 5/5
- 真实 L2/L3：PASS

## 构建

- 版本：2.2.75
- Git HEAD：ab1c0d4
- MSI：E:\codex\multi-1.0-release\dist-ui-002-295\Multi-AI-Studio-2.2.75-win-x64.msi
- SHA256：ea902c7169a6cb12b29f5b9668c92935090dfc3711335cc32adfddb2b9ded222
- 大小：223,079,019 bytes
- 签名：NotSigned

## 管理安装解包验证

- msiexec /a 到临时目录，exit 0
- 包内版本 2.2.75
- 包含 dashboard/lifecycle-ui.js
- 包含 dist/src/core/lifecycle.js
- group-chat.html 已加载 lifecycle-ui.js

## 未执行

- 未正式安装/覆盖 2.2.73；需要 BOSS 明确授权。
- 候选包未签名，不作为正式发布。
