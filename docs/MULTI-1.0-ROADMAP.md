# Multi-AI Studio 1.0 统一总施工路线图

- 审计基线：`8342abe`
- 仓库：`E:\codex\Multi-AI-Studio-recovery`
- 文件性质：规划，不是开发记录；本轮只做审计与文档
- 当前考试状态：27 执行单元，22 COMPLETED，5 BLOCKED，0 FAILED
- 当前测试证据：410/410（历史已提交日志；本轮未重跑）
- 当前正式任命：无；所有 BOSS 决策 PENDING

## 一、总目标

将 Multi 从“可运行的 AI 编排/审查平台”升级为：

```text
需求有基线
组织有岗位
任务有唯一负责人
开发有隔离工作区
交接有结构契约
审查有真实证据
成品可实时预览
发布可审批/回滚
```

不以“聊天记录”“模型自评”“单个总分”“通过率”替代工程事实。

## 二、当前成熟度判断

| 能力 | 当前 | 目标 |
|---|---|---|
| 任务/状态/存储/恢复 | 强 | 复用 |
| 权限/工作区/租约 | 强 | 复用并接授权 |
| Provider/模型 | 22/27 完成，5 BLOCKED | 27/27 状态或明确阻塞 |
| 证据/审查 | L1/L2 强；L3-L5 真实案例 BLOCKED | 有证据 PASS/ FAIL/BLOCKED |
| 考试 | 27 单元有记录，5 BLOCKED | 全状态 + BOSS 控制 |
| 审批 | 通用/计划/规则三套 | 统一 BOSS 授权 |
| 预览 | 终端/计划预览 | Web/Electron 成品 |
| 发布/回滚 | 未完成 | Release Manifest + 回滚 |
| 统一数据 | 多套 ID/日志 | 单一可追溯 ID |

## 三、里程碑

### M0：审计基线（当前）

已具备：

- 仓库审计；
- 27 执行单元清单；
- 22 COMPLETED / 5 BLOCKED 记录；
- Evidence Collector/Resolver/Manifest；
- L3/L4/L5 本地实现；
- 考试中心只读 UI；
- 410/410 历史回归。

未通过：

- 5 个 BLOCKED 未解决；
- BOSS 授权/预览/发布未完成；
- 5 个 BLOCKED 不代表 22 个已完成单元长期稳定；
- 未完成正式安装版与仓库 HEAD 的对应审计。

### M1：功能完整

**目标**：系统具备端到端闭环所需功能，而不是所有 Provider 都必须成功。

必须完成：

```text
RW-001 5 个 BLOCKED 受控重考
RW-002 考试→Task/Run/Evidence 连接
RW-003 BOSS 开发授权中心
RW-004 能力→调度/权限闭环
RW-005 真实 L3/L4/L5 可靠性
RW-006 Live Preview
RW-007 Release/Rollback
```

**M1 出口条件**：

1. 27 个执行单元均有最终状态，任何 BLOCKED 有具体原因和后续动作；
2. 每个正式开发任务有 Task/Run/唯一负责人；
3. BOSS 未批准不能进入正式开发；
4. 至少一个真实 Web 项目可生成、预览、测试、审查；
5. 审查 PASS/REJECTED/BLOCKED 由证据+程序门禁决定；
6. 可回滚的发布清单可在隔离环境演练。

### M2：质量达标

必须完成：

```text
M1 + RW-008 专项考试
     RW-009 考试中心完整 UI
     RW-010 岗位阈值校准
     RW-011 重复模块收口
     RW-012 Flake 修复
     RW-013 API 鉴权矩阵
```

**M2 出口条件**：

- 全量测试稳定通过（连续多次，非一次偶然）；
- 410+ 用例，UI-05/JobKeeper 无 flake；
- 真实 L3/L4/L5 无 False approve；
- 22/27 以上能力档案可追溯；5 个阻塞有依据；
- 考试中心有雷达图/历史/复考/BOSS 控制；
- 无自动任命、无越权；
- Electron 真实页面冒烟；
- 安全/权限/Evidence 审计通过。

### M3：正式发布

必须完成：

```text
M2 + RW-014 正式安装版核验
     RW-015 统一 ID/追溯链
     RW-016 文档索引
     RW-017 用量/费用/可观测
     RW-018 分支/工作树治理
```

**M3 出口条件**：

- Release Manifest 绑定版本、commit、测试、证据、审查、BOSS 批准；
- 发布包与安装版一致；
- 正式数据保护验证；
- 回滚演练成功；
- BOSS 最终确认；
- 历史版本/证据不可删除；
- 运行监控/费用/错误可追溯。

## 四、阶段计划

### Phase 1：考试与环境收口

范围：

```text
RW-001, RW-002, RW-005
```

关键动作：

1. 修复 5 个阻塞的环境/协议（不是降低门禁）；
2. 每个重考新 taskId/examId，保留旧记录；
3. 考试产物写入 Evidence/Resolver；
4. 修复 Qwen 结构化输出或正确 BLOCKED；
5. 用真实正确/缺陷/证据不足/N/A 案例验收。

退出：

- 27/27 有最新状态；
- 真实审查能够给出有证据 PASS/REJECTED/BLOCKED；
- 无 Mock 冒充。

### Phase 2：授权与组织

范围：

```text
RW-003, RW-004, RW-009, RW-010
```

关键动作：

1. 统一授权单（复用 ApprovalService/ManualPlan）；
2. 需求基线/变更请求；
3. 能力档案与 AgentProfile 关联；
4. 调度器读取能力，但权限由 BOSS 控制；
5. 考试中心增加 BOSS 允许/限制/禁止。

退出：

- 未授权不能开发；
- 任务有唯一负责人；
- 岗位推荐有成绩依据，但不自动任命；
- BOSS 操作可审计。

### Phase 3：成品预览与发布

范围：

```text
RW-006, RW-007
```

关键动作：

1. 隔离构建/启动；
2. Web/Electron 真实预览；
3. 预览状态机；
4. 版本切换/回退；
5. Release Manifest；
6. 回滚演练。

退出：

- BOSS 可看到真实成品；
- 预览不接触正式数据/Key；
- 发布可追溯、可回滚。

### Phase 4：质量与发布收口

范围：

```text
RW-008, RW-011, RW-012, RW-013, RW-014, RW-015, RW-016, RW-017, RW-018
```

关键动作：

1. 专项考试/隐藏 BUG/空测试/Evidence 伪造；
2. 修 flake；
3. API 鉴权矩阵；
4. 统一 ID/文档索引；
5. 安装版/发布审计；
6. BOSS 最终验收。

## 五、依赖图

```text
Phase 1 (Exam/Evidence)
  ├─→ Phase 2 (Authorization/Organization)
  │      ├─→ Phase 3 (Preview/Release)
  │      └─→ Phase 4 (Quality/Release)
  └─→ Phase 3 (needs evidence)
```

详细依赖：

- RW-001 → RW-002 → RW-004
- RW-003 → RW-004 → RW-007
- RW-005 → RW-007
- RW-006 → RW-007
- RW-008 → RW-009
- RW-011/RW-012/RW-013 → M2
- RW-014/RW-015/RW-017 → M3

## 六、质量门禁

每个阶段必须同时满足：

```text
功能：验收标准可程序化检查
证据：Git HEAD、命令、输出、Evidence ID
测试：全量回归 + 专项
审查：L3/L4/L5，不允许单一模型自批
安全：权限/隔离/Key/正式数据
可回滚：阶段产物有回退点
审计：报告、原始日志、失败记录
```

禁止：

- 用 Mock 冒充真实 Provider；
- 用 BLOCKED 当 0 分；
- 用单一总分决定岗位；
- 用 GPT 批准覆盖 Qwen 失败；
- 用静态图当 Live Preview；
- 未经 BOSS 审批发布。

## 七、风险与应对

| 风险 | 影响 | 应对 |
|---|---|---|
| Provider 不稳定 | 考试/审查无法完成 | 重试上限、适配器分层、保留 BLOCKED |
| 模型格式错误 | 无法形成有效审查 | 严格 Schema、一次修复、Resolver 拒绝 |
| 证据身份弱 | 伪造/争议 | Manifest/HMAC + 未来 CA/签名；不把哈希当身份 |
| 预览安全 | 正式数据泄露 | 隔离环境、无正式 Key/DB、只读挂载 |
| 发布回滚不完整 | 不可恢复 | Release Manifest + 回滚演练 |
| 历史分支/文档膨胀 | 维护困难 | 单一索引/归档，不删除证据 |
| 测试 flake | 误判质量 | 隔离时序测试、重复全量、根因修复 |

## 八、当前不应开始的工作

按用户指令，本轮不开始实施：

- 不修改源码/配置；
- 不实现 BOSS 授权/预览/发布；
- 不重跑/重录真实 Provider 考试；
- 不自动任命岗位；
- 不清理旧分支/证据。

下一步必须先由 BOSS/GPT 对四份审计文档进行架构评审，确认范围、优先级和 M1 边界，再按 Phase 1 开始。

## 九、审计交付

- `docs/INDUSTRY-ARCH-COMPARISON.md`
- `docs/MULTI-MASTER-INVENTORY.md`
- `docs/MULTI-REMAINING-WORK.md`
- `docs/MULTI-1.0-ROADMAP.md`
- `docs/evidence/AUDIT-20261129-repo-state.json`

审计提交在独立分支 `audit/industry-arch-master-inventory-20261129`，不覆盖现有分支。
