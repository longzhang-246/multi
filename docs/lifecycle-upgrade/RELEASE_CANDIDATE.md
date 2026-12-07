# 2.2.78 候选包验证

日期：2026-12-01

## 构建

- 版本：2.2.78
- Git HEAD：`ead3262`
- MSI：`E:\codex\multi-1.0-release\dist-ui-002-299\Multi-AI-Studio-2.2.78-win-x64.msi`
- SHA256：`b751a8ea51722be1c76aa943e58336804a3fec28248e981088299160c8816cfe`
- 大小：223,079,019 bytes
- 签名：NotSigned

## 验证

- 全量回归：415/415 PASS
- 正式安装：exit 0，安装版本 2.2.78
- 回滚演练：2.2.78 → 卸载 → 2.2.73 → 重装 2.2.78，全部 exit 0
- 正式数据未覆盖：48 projects / 309 tasks / 275 runs
- 安装版 UI：10 个设计节、确认基线按钮、最小主导航
- 安装包代码真实 L2：PASS

## 未完成

- 安装包未签名。
