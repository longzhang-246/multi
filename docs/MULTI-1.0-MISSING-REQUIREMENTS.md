# Multi-AI Studio 1.0 缺失需求与缺口清单

- 基线：`8342abe`
- 审计分支：`audit/industry-arch-master-inventory-20261129`
- 需求总数：77
- 本文件只列缺口，不开发、不修复、不降低门禁

## 一、缺口统计

```text
NOT_STARTED：14
DEFECT：2
DUPLICATE：1
UNKNOWN：2
此前完全遗漏：11
```

PARTIAL 42 条不等同于缺失；它们有实现但未达到需求验收标准，详见追踪矩阵。

## 二、完全未实现（NOT_STARTED，14 条）

### BOSS 与授权

- `REQ-M01-004` BOSS 开发审批单与 12 状态
- `REQ-M01-006` BOSS 对最终成果与发布确认
- `REQ-M03-008` BOSS 设置允许/限制/禁止并按档案派单
- `REQ-M04-002` 按真实考试结果分配岗位
- `REQ-M05-002` 能力匹配与自动分配
- `REQ-M12-003` 发布前验收与 BOSS 批准
- `REQ-M12-004` 备份、失败回滚、保留历史版本
- `REQ-M12-005` Release Manifest 与签名链

### 预览

- `REQ-M09-001` Web 成品实时预览
- `REQ-M09-002` Electron 成品实时预览
- `REQ-M09-003` 图片/PPT/Excel 预览
- `REQ-M09-004` 成员/任务/版本切换、实时刷新、回退
- `REQ-M09-005` 真实状态机与隔离安全

### 质量专项

- `REQ-M08-008` 空测试/假通过/正确误拒/长任务/交接/隐藏 BUG 专项

## 三、存在缺陷（DEFECT，2 条）

### REQ-M08-003 L3 独立审查

- 现状：L3 协议/Resolver 已实现；
- 真实 Qwen 复核连续 `FORMAT_ERROR`；
- 正确案例在 L5 被 BLOCKED；
- 不得把 BLOCKED 当 PASS。

### REQ-M08-004 L4 双 AI 交叉复核

- 已有双审查/交叉复核；
- 真实交叉复核报告 `missedByFirst`；
- 交叉复核不能覆盖第一位的失败；
- 需要修复 Provider 输出/交叉复核协议后重考。

## 四、重复/废弃（DUPLICATE，1 条）

- `REQ-M08-009` 审查/审批/预算/日志模块去重收口。

重复不代表可以删除。现有 `review*`、`approvals/manual-plans/engineering-rules`、`budget*`、`project-log/project-session-log` 需要统一接口/事实源，保留历史兼容。

## 五、待核实（UNKNOWN，2 条）

- `REQ-M12-006` 发布包与 Git HEAD/安装版对应；
- `REQ-M13-002` API 鉴权矩阵/越权测试。

当前无法从仓库内只读证据证明安装包与 HEAD 一致，也无法证明 75 个 API 的完整鉴权矩阵。

## 六、此前完全遗漏（11 条）

这里的“遗漏”指未进入此前 QUAL/Q003/最终审计需求清单，需要补立编号；并不是说代码完全没有：

1. `REQ-M01-001` 原始需求不可被成员聊天覆盖
2. `REQ-M01-004` BOSS 开发审批单与 12 状态
3. `REQ-M01-006` BOSS 最终成果/发布确认
4. `REQ-M03-008` BOSS 允许/限制/禁止并按档案派单
5. `REQ-M08-008` 质量专项
6. `REQ-M09-001` Web 实时预览
7. `REQ-M09-002` Electron 实时预览
8. `REQ-M09-003` 图片/PPT/Excel
9. `REQ-M09-004` 版本切换/实时刷新/回退
10. `REQ-M09-005` 预览状态机/隔离
11. `REQ-M12-005` Release Manifest/签名链

## 七、非 NOT_STARTED 但阻断验收的缺口

### 考试

```text
27 执行单元：22 COMPLETED / 5 BLOCKED / 0 FAILED
```

5 个 BLOCKED：

- Qwen qwen-turbo：HTTP 429；
- Codex codex-cli：CLI 不支持该模型；
- WorkBuddy auto：JSON 截断；
- WorkBuddy glm-5.1：CLI 502/无文本；
- Kimi kimi-k3：JSON 截断。

BLOCKED 不是 0 分，也不是能力通过；必须保留环境/协议原因。

### 测试

`qual-002-r1-full-regression.log` 记录 410/410，但历史有两轮 flake：

- UI-05：403 通过/6 失败；
- JobKeeper：408 通过/1 失败；
- 隔离复跑均通过。

因此测试“有历史通过证据”，但稳定性仍有缺口。

### 数据/连接

- Exam taskId 未进入统一 StateStore Task/Run；
- 能力档案未写入 AgentProfile；
- Scheduler 不读取能力档案；
- Preview/Release 不从 L5 读取结果；
- BOSS 授权不控制 Agent 权限/预算；
- 安装版与 HEAD 未核实。

## 八、缺失验收标准

每条 NOT_STARTED 的完整验收标准在追踪矩阵中；本文件强调：

- BOSS 授权：未 APPROVED 不得开发；
- 能力/岗位：必须有真实成绩 + BOSS 确认；
- 预览：必须真实运行，不接受静态图；
- 发布：必须有 Manifest、审批、回滚；
- 专项：必须真实执行，不能只写 prompt/报告；
- API：必须逐项鉴权并有越权测试；
- 正式安装版：必须可追溯到 commit。

## 九、结论

当前需求基线已能指导分阶段规划，但**不能冻结为最终基线**：

- 14 条未实现；
- 2 条 DEFECT；
- 2 条 UNKNOWN；
- 5 个考试 BLOCKED；
- 11 条历史遗漏已补立，但需 BOSS 确认验收口径。
