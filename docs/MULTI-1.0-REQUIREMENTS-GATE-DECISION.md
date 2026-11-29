# Multi-AI Studio 1.0 需求关口决定

- 被审基线：`5e4d990`
- 上游基线：`c8edd7d`
- 审核分支：`audit/arch-review-002-20261129`
- 决定时间：2026-11-29
- 决定人：DeepSeek（审计执行），不是 BOSS/GPT 批准

## 一、决定摘要

```text
GATE 1：未通过 / 未冻结
GATE 2：未开放
GATE 3：未开放
REQ-BASELINE-1.0：DRAFT / NOT FROZEN
```

原因：**不是功能未开发**，而是需求治理仍有未闭合项：

- 10 项补充需求尚未 BOSS 确认；
- L1/L2/L3 未正式落表；
- 13 项 BOSS 确认未完成；
- 20 个问题中 16 个属于 GATE1；
- 4 个依赖环仍存在于原矩阵；
- 39/39 覆盖存在强制映射；
- M12-004 分类错误；
- 2 个 DEFECT/2 个 UNKNOWN 需要在 GATE2/GATE3 明确阻断。

## 二、GATE 1：需求基线冻结

### 2.1 当前需求数量

```text
原基线：77
补充需求：10
DRAFT 总数：87
```

来源：

```text
原 USER：67
原 ARCH（L3）：7
原 PENDING（L1 待确认）：3
新增 L1 候选：10
```

目标分层：

```text
L1 候选：67 + 3 + 10 = 80
L2 已批准技术方案：0
L3 架构建议：7
```

**注意**：80 条 L1 候选并非全部 BOSS 已确认；当前仍为 DRAFT。L2=0 意味着技术实现方案尚未正式批准。

### 2.2 10 项遗漏是否补充

**已全部登记为补充需求 10/10**，但**未获 BOSS 批准**，因此不能让 GATE1 通过。

| 编号 | 需求 | 层级 | 状态 |
|---|---|---|---|
| REQ-M01-007 | 完整真实项目交付与 BOSS 验收 | L1 候选 | NOT_STARTED |
| REQ-M01-008 | L1/L2/L3 基线治理 | L1 候选 | NOT_STARTED |
| REQ-M03-009 | 考试中心完整 UI | L1 候选 | PARTIAL |
| REQ-M03-010 | 团队能力聚合 | L1 候选 | NOT_STARTED |
| REQ-M04-007 | BOSS 正式岗位任命记录 | L1 候选 | NOT_STARTED |
| REQ-M05-007 | 付费调用/Provider切换/重试策略 | L1 候选 | NOT_STARTED |
| REQ-M08-010 | 真实项目验收证据 | L1 候选 | NOT_STARTED |
| REQ-M12-007 | 安装包独立运行/升级/回滚 | L1 候选 | PARTIAL |
| REQ-M12-008 | 历史版本/证据保留 | L1 候选 | PARTIAL |
| REQ-M13-006 | 安装版/正式数据 provenance | L1 候选 | UNKNOWN |

### 2.3 20 个问题的 GATE 归属

```text
GATE 1：16
GATE 2：2
GATE 3：2
```

GATE1 问题（需求/治理）：

```text
ARI-001 完整真实项目交付需求缺失
ARI-002 L1/L2/L3 分层缺失
ARI-003 BOSS验收/发布环
ARI-004 BOSS能力控制/岗位环
ARI-005 需求保存/版本环
ARI-006 Task/权限环
ARI-007 覆盖强制映射
ARI-008 M12-004 分类错误
ARI-009 需求重复
ARI-010 成绩趋势重复
ARI-011 审查/门禁边界
ARI-012 Live Preview 顶层验收要求
ARI-013 考试中心完整 UI 需求
ARI-014 团队能力需求
ARI-017 BOSS 授权/任命需求
ARI-018 付费调用策略
```

GATE2 问题：

```text
ARI-016 14 项未开始依赖顺序/DAG
ARI-020 重复模块收口
```

GATE3 问题：

```text
ARI-015 L3/L4 DEFECT + 2 UNKNOWN 发布阻断
ARI-019 安装版 provenance / API 鉴权
```

### 2.4 M12-004 分类修正

原基线：

```text
REQ-M12-004 = NOT_STARTED
```

历史证据：

```text
MULTI_AI_STUDIO_2_0_PROGRESS.md：2.0.0 RC4 安装运行；1.0.8 回滚启动成功
```

修正决定：

```text
REQ-M12-004 = PARTIAL
```

含义：

- 历史 2.0 手动回滚有证据；
- 当前 HEAD `8342abe/c8edd7d` 的统一回滚中心未实现；
- 不能标 DONE；
- 不能继续标完全 NOT_STARTED；
- GATE3 必须重新在当前 HEAD 验证安装/回滚。

### 2.5 GATE1 通过条件

必须全部满足：

1. 10 项补充需求逐项 BOSS 确认；
2. 80 条 L1 候选逐项登记确认状态；
3. L1/L2/L3 字段落表；
4. 6 组重复合并；
5. 4 个依赖环改成单向 DAG；
6. 39/39 覆盖改为 DIRECT/PARTIAL/META；
7. M12-004 改为 PARTIAL；
8. 13 项 BOSS 确认逐项决策；
9. 2 DEFECT/2 UNKNOWN 保留状态并写明 GATE2/3 阻断；
10. BOSS 批准冻结。

### 2.6 GATE1 决定

```text
技术审计：可以提交 BOSS 冻结审议
实际冻结：不通过；等待 BOSS
```

功能未开发不阻塞 GATE1；当前阻塞是需求治理与 BOSS 确认。

## 三、GATE 2：工程实施准入

### 3.1 当前准入状态

```text
正式准入模块：0
条件候选模块：5（M03/M06/M08/M10/M13）
阻塞模块：8（M01/M02/M04/M05/M07/M09/M11/M12）
```

0 个正式准入，因为 GATE1 未冻结、没有 BOSS 开发授权、技术方案未批准。

### 3.2 条件候选（仍需 BOSS）

| 模块 | 条件 | 不能开始的原因 |
|---|---|---|
| M03 考试/能力 | 修考试 UI、能力控制需求 | BOSS 未批；5 BLOCKED |
| M06 任务/Store | 先消除 Task/权限环 | 无 BOSS 授权；任务/证据未统一 |
| M08 质量 | L1/L2 已有；L3/L4 需修 | L3/L4 DEFECT；无真实项目方案 |
| M10 上下文 | 先建立 Requirement 实体 | 需求版本环未消除 |
| M13 安全/日志 | 先定义权限策略独立入口 | API 鉴权矩阵 UNKNOWN |

### 3.3 阻塞模块

| 模块 | 主阻塞 |
|---|---|
| M01 BOSS 需求/授权 | GATE1 未冻结；12 状态授权单未定义 |
| M02 GPT 总指挥 | L3/L4 缺陷；总指挥权限边界未固定 |
| M04 组织/岗位 | M03-008/M04-002 环；BOSS 任命缺失 |
| M05 协同调度 | 能力匹配、交接、冲突依赖未闭环 |
| M07 自动开发 | 5 Provider BLOCKED；隔离/预览未闭环 |
| M09 Live Preview | 无技术方案/实现 |
| M11 履历/成本 | 统一数据模型/UI 未完成 |
| M12 发布/回滚 | BOSS 验收/发布环；Manifest/回滚缺失 |

## 四、GATE 3：正式交付验收

GATE3 未开放，因为 GATE1/2 未通过。

完整验收条件：

1. 一个 BOSS 原始需求冻结版本；
2. 一张 BOSS 批准开发授权单；
3. 能力档案匹配和唯一负责人；
4. 两个以上 AI 真实协作/交接；
5. 隔离仓库真实代码和提交；
6. 至少 Web/Electron 一个真实成品预览；
7. 自动测试真实发现并修复至少一个 BUG；
8. L3/L4/L5 独立审查通过；
9. 安装包生成；
10. 独立环境安装运行；
11. 发布、备份、升级、回滚验证；
12. BOSS 最终验收；
13. 全链 Evidence/Token/费用/回滚证据；
14. 单元测试不能替代以上。

当前状态：上述 1-14 均无一次完整满足；**GATE3 不通过**。

## 五、13 项 BOSS 确认

已有 3 项：

```text
M04-002 / M09-004 / M12-004
```

新增 10 项：

```text
M01-007 / M01-008 / M03-009 / M03-010 / M04-007
M05-007 / M08-010 / M12-007 / M12-008 / M13-006
```

合计 13 项待 BOSS。

## 六、最终决定

```text
GATE 1 = BLOCKED（需求治理 + BOSS 确认）
GATE 2 = NOT OPEN
GATE 3 = NOT OPEN
REQ-BASELINE-1.0 = DRAFT
```

不开始 RW-001～RW-018；不自动任命；不冻结。

等待 BOSS 确认，再交 GPT 独立架构审核。

## 七、证据

- `docs/MULTI-ARCH-REVIEW-002-ISSUES.md`
- `docs/MULTI-1.0-DEPENDENCY-DAG.md`
- `docs/evidence/MULTI-ARCH-REVIEW-002-evidence.json`
- 原始 `MULTI-REQ-001-requirements.json` 与审核文档保留
