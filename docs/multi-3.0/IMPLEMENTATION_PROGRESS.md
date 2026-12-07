# Multi 3.0 实施进度

日期：2026-12-02  
分支：`feature/multi-3.0`  
工作区：`E:\codex\Multi-AI-Studio-3.0-dev`  
状态：**第一批基础闭环已实现，未完成全部 60 项**

## 已完成/进行中

| 任务 | 状态 | 证据 | 说明 |
|---|---|---|---|
| M3-001 | IN_PROGRESS | `bootstrap.ts` + `/api/v3` | 16 个服务可装配；真实 HTTP `/api/v3/health` 已验证；UI 未接 |
| M3-002 | IN_PROGRESS | `schema.ts`、`db.ts` | 真实 SQLite、WAL、外键、事务、版本 1 |
| M3-003 | IN_PROGRESS | `plans.ts`、schema triggers | 已批准 Plan 内容不可变；需求/审批哈希 |
| M3-004 | IN_PROGRESS | `tasks.ts` recoverExpired | 过期 Lease 恢复；未做完整启动自检 |
| M3-005 | IN_PROGRESS | `plans.ts` BOSS/session | 身份、会话、Ed25519 验证；无密钥轮换 UI |
| M3-006 | IN_PROGRESS | `plans.ts` approve | Plan 审批；未覆盖全部审批类型 |
| M3-007 | IN_PROGRESS | core.test.ts | 伪造签名/撤销会话/过期测试 |
| M3-013 | IN_PROGRESS | PlanService | propose/approve/activate；无 compare/archive |
| M3-014 | IN_PROGRESS | validateSnapshot | 循环/悬空/跨计划拒绝；无关键路径 |
| M3-015 | IN_PROGRESS | TaskScheduler | PENDING/READY/RUNNING/COMPLETED；未全状态 |
| M3-028 | IN_PROGRESS | TaskScheduler | claim/complete/lease；无独立 worker 进程 |
| M3-032 | IN_PROGRESS | ReviewService | 独立审查/考试/权限；无 Git HEAD 绑定 |
| M3-041 | IN_PROGRESS | DeliveryService | 真实文件扫描/SHA/大小 |
| M3-042 | IN_PROGRESS | DeliveryService | 空预期默认 BLOCKED；无 BOSS 签收 |
| M3-003 | IN_PROGRESS | `schema.ts` + `lifecycle.test.ts` | 需求原文/版本 UPDATE/DELETE 拒绝；Plan 内容不可变 |
| M3-013 | IN_PROGRESS | `plans.ts` compare/restore | 版本比较、回滚为新提案；无归档 UI |
| M3-015 | IN_PROGRESS | `state.ts` TaskStateMachine | 状态转移校验、完成需证据；Scheduler 尚未全接线 |
| M3-030 | IN_PROGRESS | `reservations.ts` FileReservationService | 目录/子文件重叠、大小写/斜杠、Lease、释放审计 |
| M3-006 | IN_PROGRESS | `approvals.ts` ApprovalCenter | 通用审批消费/hash/签名/一次性；未接全部 UI |
| M3-007 | IN_PROGRESS | `approval_exam.test.ts` | 伪造签名/绑定不匹配/重放拒绝 |
| M3-019 | IN_PROGRESS | `exam.ts` ExamRunner | 5 题评分、阈值/状态；非真实 AI 题库 |
| M3-036 | IN_PROGRESS | `roadmap.ts` RoadmapService | DAG 节点/边/nextReady；未接 UI |
| M3-043 | IN_PROGRESS | `audit.ts` / ApprovalCenter | 审计链/审批 Outbox；外部锚点未独立服务 |
| M3-027 | IN_PROGRESS | `git.ts` + reservations | Worktree 隔离基础；未接真实多 Worker |
| M3-031 | IN_PROGRESS | `git.ts` GitWorktreeService | 创建/提交/diff/移除；无合并冲突解决 |
| M3-042 | IN_PROGRESS | `delivery.ts` accept | BOSS 签收与 manifest hash/审批消费原子化 |
| M3-027 | IN_PROGRESS | `git.ts` + reservations | Worktree 隔离基础；无 Worker 接入 |
| M3-031 | IN_PROGRESS | `git.ts` GitWorktreeService | 创建/提交/diff/移除；无冲突解决 |
| M3-042 | IN_PROGRESS | `delivery.ts` accept | BOSS 签收 + manifest hash + 审批消费原子化 |
| M3-004 | IN_PROGRESS | `recovery.ts` StartupRecoveryService | DB/Plan/Lease/Reservation 启动恢复；未接主进程启动 |
| M3-043 | IN_PROGRESS | `anchor.ts` SignedAnchorStore | 独立 JSONL 锚点、Ed25519 签名、链校验；未接审计写入 |
| M3-047 | IN_PROGRESS | `dashboard/multi3.html` | 路线图/进度/审批页；未覆盖全部 UI |
| M3-048 | IN_PROGRESS | `multi3.html` 响应式布局 | 仅该页面 |
| M3-050 | IN_PROGRESS | `migrate.ts` | 2.2.85 样本迁移；旧任务 PENDING/LEGACY_UNVERIFIED |
| M3-051 | IN_PROGRESS | `migrate.ts` | dry-run/计数/哈希/备份回滚；无正式数据迁移 |
| M3-025 | IN_PROGRESS | `provider-runtime.ts` | 复用 Codex Provider 接口；未真实调用/额度验证 |
| M3-026 | IN_PROGRESS | `provider-runtime.ts` | 复用 DeepSeek Provider 接口；未真实调用/额度验证 |
| M3-044 | IN_PROGRESS | `monitoring.ts` ProviderMonitor | Provider 健康快照；未接真实 UI/告警 |
| M3-045 | IN_PROGRESS | `monitoring.ts` HealthMonitor | DB/审计/Lease/Outbox/Runtime 指标 |
| M3-046 | IN_PROGRESS | `monitoring.ts` FaultPolicy | 固定故障决策；未接自动恢复执行 |
| M3-034 | IN_PROGRESS | `quality.ts` TestRunner | 真实命令/exit/stdout/stderr/超时；未接全部测试类型 |
| M3-057 | IN_PROGRESS | `quality.ts` QualityGate | 报告-only/无测试/测试失败拒绝；未接 Scheduler 完成路径 |
| M3-055 | IN_PROGRESS | `continuity.ts` ExperienceCenter | 真实结果聚合；未接完整能力档案 |
| M3-056 | IN_PROGRESS | `continuity.ts` ContextMonitor/ContinuationService | 65/70/75 阈值、续接幂等；未接主循环 |
| M3-058 | IN_PROGRESS | `continuity.ts` ExperienceCenter | 成功率/耗时排序；未接分配策略 |
| M3-033 | IN_PROGRESS | `static-quality.ts` | eval/硬编码密钥/TODO/console 扫描 |
| M3-059 | IN_PROGRESS | `summaries.ts` | 自动汇总任务/测试/审查/交付物并持久化 |
| M3-008 | IN_PROGRESS | `requirements.ts` | 原始需求/冻结版本；附件未做 |
| M3-009 | IN_PROGRESS | `requirements.ts` | 变更申请/审批/新版本/拒绝 |
| M3-010 | IN_PROGRESS | `requirements.ts` BrainService | 大脑只能 propose，不能冻结/审批 |
| M3-011 | IN_PROGRESS | `requirements.ts` diff | 版本差异；自动需求理解未接模型 |
| M3-012 | IN_PROGRESS | PlanService propose | 完整计划生成边界；无 AI Planner 实现 |
| M3-021 | IN_PROGRESS | `chat.ts` | 显式 @、消息不可变、会话 |
| M3-022 | IN_PROGRESS | `chat.ts` | 分别派发/幂等/禁静默换人 |
| M3-023 | IN_PROGRESS | `chat.ts` | 聊天不创建 Plan/任务 |
| M3-029 | IN_PROGRESS | `operations.ts` FileAccessService | 读写权限/路径检查/访问日志 |
| M3-035 | IN_PROGRESS | `operations.ts` DefectService | OPEN→FIXING→FIXED→VERIFIED→CLOSED |
| M3-038 | IN_PROGRESS | `operations.ts` AgentPanelService | 当前任务/最后 Runtime 状态 |
| M3-052 | IN_PROGRESS | `e2e.test.ts` | 需求→Plan→审批→Worker→审查→交付全链；Scripted Runtime，非真实 AI |
| M3-054 | IN_PROGRESS | `requirements.ts`/`plans.ts`/`api.ts` | 需求冻结、Plan 激活、变更审批 API；无独立确认 UI |
| M3-040 | IN_PROGRESS | `preview.ts` + `/api/v3/.../preview` | 安全预览路径/大小/MIME + HTTP 路由；未接 iframe UI |
| M3-049 | IN_PROGRESS | `multi3.html` | 激活确认/预览入口；未覆盖全部操作 |
| M3-053 | IN_PROGRESS | `RELEASE_3.0.0.md` + release manifest + `update.ts` | MSI/回归/manifest；签名更新、文件级升级回滚模拟；未做 MSI per-user 安装 |
| M3-060 | IN_PROGRESS | recoverExpired | 仅 Lease 恢复，非完整自检 |

其余 45 项：**NOT_STARTED**。

## 测试结果

```text
core=0
tasks=0
delivery=0
governance=0
agents=0
lifecycle=0
reservations=0
approvalExam=0
git=0
recoveryAnchor=0
bootstrap=0
api=0
http=0
ui=0
migrate=0
provider=0
worker=0
osworker=0
monitor=0
quality=0
continuity=0
summary=0
requirements=0
chat=0
ops=0
e2e=0
preview=0
release=0
releaseManifest=0
update=0
requirementsFreeze=0
apiRoutes=0
git=0
```

原始日志：

- `m3-core-test.log`
- `m3-tasks-test.log`
- `m3-delivery-test.log`
- `m3-build.log`

覆盖：

- SQLite `foreign_keys=ON`、WAL
- BOSS Ed25519 验签、会话撤销、审批哈希绑定
- 已批准 Plan 任务 INSERT/UPDATE 拒绝
- DAG 循环拒绝
- 审计链重算，anchor 篡改检测
- Scheduler claim/complete/lease 过期/fencing
- Reviewer 自审拒绝
- 交付真实 EXE 文件大小/SHA；缺失与空预期 BLOCKED

## 阻塞

1. 60 项中 45 项未开始；不能宣布完成。
2. M3-019 能力考试尚未实现，生产成员仍不能获得授权；测试中使用 PASSED 夹具。
3. UI、API 接入、迁移、安装包尚未开始。
4. 2.2.85 基线测试未在当前干净环境重跑。
5. `better-sqlite3` 从 13 降到 11.10.0（Node 20 兼容）；这是新增依赖，需审查。
6. 没有正式 3.0 生产数据库，当前只在临时目录测试。

## 下一批（按 DAG）

1. M3-004 完整启动自检/Outbox relay
2. M3-019 能力考试 + M3-018 岗位 + M3-017 成员中心
3. M3-016 任务分配中心
4. M3-024 统一 Agent Runtime
5. M3-027/031 Worktree/Git
6. M3-036/037 路线图/进度
7. M3-043 审计锚点外部化
8. M3-050/051 迁移
