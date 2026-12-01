# 2.2.74 候选包验证

日期：2026-12-01

## 构建

- 版本：2.2.74
- Git HEAD：3dd2f92
- MSI：E:\codex\multi-1.0-release\dist-ui-002-294\Multi-AI-Studio-2.2.74-win-x64.msi
- SHA256：4b2e43a684cf97989822ad63c6f4e7e8470e3c646619e8f267b9220fcdba5620
- 大小：223,079,019 bytes
- 签名：NotSigned

## 管理安装解包验证

- 方式：msiexec /a，解包到临时目录，不安装、不覆盖正式安装
- 结果：exit 0
- 包内版本：2.2.74
- 包含 dashboard/lifecycle-ui.js
- 包含 dist/src/core/lifecycle.js
- group-chat.html 已加载 lifecycle-ui.js

## 未执行

- 未执行正式安装/升级，因为全量回归仍未通过。
- 未用候选包跑真实 L2/L3；真实 L2/L3 使用源码独立实例完成。
- 候选包不作为正式发布。
