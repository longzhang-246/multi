# Multi 3.0 第三阶段任务账本

> 任务书标称 35 项，实际列出 33 项；本表不擅自补造。

| ID | 任务 | 组 | 负责人 | 映射旧任务 | 依赖 | 状态 |
|---|---|---|---|---|---|---|
| UI-01 | 六项导航与桌面主窗口 | A | DeepSeek | M3-047 | - | **NOT_STARTED** |
| UI-02 | 工作台 | A | DeepSeek | M3-036 | UI-01 | **NOT_STARTED** |
| UI-03 | 我的项目 | A | DeepSeek | M3-050 | UI-01 | **NOT_STARTED** |
| UI-04 | 需求管理 | A | DeepSeek | M3-008 | UI-01 | **NOT_STARTED** |
| UI-05 | Plan 管理 | A | DeepSeek | M3-013 | UI-04 | **NOT_STARTED** |
| UI-06 | 项目执行路线 | A | DeepSeek | M3-037 | UI-02, UI-05 | **NOT_STARTED** |
| UI-07 | AI 群聊 | A | DeepSeek | M3-021 | UI-01 | **NOT_STARTED** |
| UI-08 | AI 团队 | A | DeepSeek | M3-017 | UI-01 | **NOT_STARTED** |
| UI-09 | 我的成果 | A | DeepSeek | M3-041 | UI-06 | **NOT_STARTED** |
| UI-10 | 设置 | A | DeepSeek | M3-005 | UI-01 | **NOT_STARTED** |
| CORE-01 | Scheduler 暂停恢复超时重试 | B | DeepSeek | M3-028 | - | **NOT_STARTED** |
| CORE-02 | Lease/Fencing/崩溃恢复 | B | DeepSeek | M3-004 | CORE-01 | **NOT_STARTED** |
| CORE-03 | Outbox Relay 重试死信恢复 | B | DeepSeek | M3-028 | CORE-01 | **NOT_STARTED** |
| CORE-04 | Handoff BOSS 审批 | B | DeepSeek | M3-016 | CORE-01 | **NOT_STARTED** |
| CORE-05 | 真实 DAG/关键路径进度 | B | DeepSeek | M3-037 | UI-06 | **NOT_STARTED** |
| CORE-06 | 统一状态机 | B | DeepSeek | M3-015 | CORE-01 | **NOT_STARTED** |
| CORE-07 | 群聊/任务/Agent/Plan 追踪 | B | DeepSeek | M3-023 | CORE-04 | **NOT_STARTED** |
| CORE-08 | 交付扫描/路径/SHA | B | DeepSeek | M3-042 | CORE-05 | **NOT_STARTED** |
| AI-01 | 大脑指挥协议 | C | DeepSeek | M3-010 | CORE-06 | **NOT_STARTED** |
| AI-02 | 考试/岗位权限 | C | DeepSeek | M3-019 | AI-01 | **NOT_STARTED** |
| AI-03 | 真实 Provider 调用/流/取消/费用 | C | DeepSeek | M3-026 | AI-01 | **NOT_STARTED** |
| AI-04 | 上下文续接不丢需求/Plan/历史 | C | DeepSeek | M3-056 | AI-01 | **NOT_STARTED** |
| AI-05 | 真实开发闭环 | C | DeepSeek | M3-052 | AI-02, AI-03, AI-04 | **NOT_STARTED** |
| MIG-01 | 2.2.85 数据盘点/字段清单 | D | DeepSeek | M3-050 | - | **NOT_STARTED** |
| MIG-02 | 消息/事件/运行/测试/审查/用量迁移 | D | DeepSeek | M3-051 | MIG-01 | **NOT_STARTED** |
| MIG-03 | 隔离副本迁移/对账/备份/回滚 | D | DeepSeek | M3-051 | MIG-02 | **NOT_STARTED** |
| WIN-01 | 安装脚本退出码修复 | E | DeepSeek | M3-053 | - | **NOT_STARTED** |
| WIN-02 | 安装后启动验证 | E | DeepSeek | M3-053 | WIN-01 | **NOT_STARTED** |
| WIN-03 | VM 全新安装/升级/卸载/回滚 | E | DeepSeek | M3-053 | WIN-02 | **NOT_STARTED** |
| TEST-01 | 小型真实项目 | F | DeepSeek | M3-052 | UI-06, CORE-08 | **NOT_STARTED** |
| TEST-02 | 中型真实项目 | F | DeepSeek | M3-052 | TEST-01 | **NOT_STARTED** |
| TEST-03 | 综合多模块项目 | F | DeepSeek | M3-052 | TEST-02 | **NOT_STARTED** |
| TEST-04 | 真实 AI E2E 记录 | F | DeepSeek | M3-052 | AI-05, TEST-03 | **NOT_STARTED** |