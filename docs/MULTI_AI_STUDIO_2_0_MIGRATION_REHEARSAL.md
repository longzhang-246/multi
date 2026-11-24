# Multi-AI Studio 2.0 Schema v2 迁移演练记录

- 日期：2026-11-24
- 来源：当前 1.0.8 用户数据**副本**
- 正式用户目录：未修改
- 演练目录：
  `C:\Users\user\Documents\Codex\2026-11-23\ni\outputs\Provider-status\migration-rehearsal-20261124`

## 步骤

```text
复制 studio 数据目录到演练目录
→ dry-run
→ 实际迁移
→ 检查 state 版本/数量/teamId
→ rollback
→ 检查恢复 v1
```

## 结果

```text
迁移前：state version 1
迁移后：state version 2
项目：3
Task：4
Usage：3
项目 teamId：team-default
备份目录：data.v1-backup-2026-11-24T11-33-46-086Z
回滚后：state version 1
回滚后项目/Task/Usage 数量不变
```

迁移报告：

```text
verification/migration-rehearsal.log
```

## 结论

- 迁移工具在真实数据副本上可执行；
- 历史数量保持不变；
- 迁移前自动备份；
- 回滚可用；
- **正式用户数据尚未迁移，等待用户确认。**
