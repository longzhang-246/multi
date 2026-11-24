# Multi-AI Studio 2.0.0 RC1 检查点

> 这是候选包，不是最终 2.0.0 交付。正式用户数据未迁移，1.0.8 安装未被覆盖。

## 包

```text
Multi-AI-Studio-2.0.0-win-x64.msi
SHA-256: 176a6bfde02fcdc1bb72d7e784b9aa018f8b6a7aae4b69219786e801b63fe0aa
签名: NotSigned
```

位置：

```text
C:\Users\user\Documents\Codex\2026-11-23\ni\outputs\Provider-status\release-2.0.0-rc1
```

## 验证

```text
npm run build: PASS
全量回归: 315/315 PASS
MSI 管理安装解包: PASS
解包 package.json: version 2.0.0 / product Multi-AI Studio
安装覆盖 1.0.8: 未执行
正式用户数据迁移: 未执行
```

迁移演练已在用户数据副本上完成 v1→v2→rollback，项目/Task/Usage 数量保持一致。

## 已完成能力

- 动态 Provider（DeepSeek/OpenAI/Qwen/Claude/豆包/custom/Codex）；
- Claude 原生 Messages Adapter；
- 项目团队、负责人、Task 团队快照；
- 角色 primary/fallback 主备链；
- 项目聊天真实模型回复、@Agent、确定性摘要；
- 任务分支/Worktree/进度；
- 逐 Agent 预览状态；
- 全备用不可用暂停；
- 主 Agent 恢复记录与显式 resume；
- 全局/Provider/Project/Task/Run/Model/Agent 预算；
- Schema v2 迁移/回滚工具；
- Codex 1.0.8 价格/验证修复。

## 已知缺口（发布阻断）

- 并发预算预留；
- LobsterAI / WorkBuddy 真实接入；
- 豆包/Claude 真实账户验收；
- AI 生成摘要/需求变更分类；
- 完整事件流动画；
- 正式用户数据迁移；
- 最终 2.0.0 安装包和验收报告。

## 使用限制

RC1 只用于隔离测试，不建议覆盖当前 1.0.8 安装，不建议直接迁移正式用户数据。
