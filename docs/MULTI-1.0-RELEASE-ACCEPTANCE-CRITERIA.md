# Multi-AI Studio 1.0 正式交付验收标准

- 基线：`5e4d990`
- 审核分支：`audit/arch-review-002-20261129`
- 性质：GATE 3 标准，不执行交付
- 当前 GATE3：未开放/未通过

## 一、GATE3 定义

GATE3 不是“测试通过”，而是证明 Multi 能完成一次完整的真实工作：

```text
BOSS 需求
→ 需求基线
→ 开发授权
→ 能力匹配
→ 任务分配
→ 多 AI 协作/交接
→ 真实代码
→ 实时成品预览
→ 自动测试/修复
→ 独立审查
→ 安装包
→ 独立环境安装/运行
→ 发布/备份/升级/回滚
→ BOSS 最终验收
```

必须至少一次完整、可复现、全程证据齐全；不能拿模块、单测、考试或历史平台发布替代。

## 二、真实项目验收矩阵

| # | 验收项 | 必须证据 | 通过判定 |
|---|---|---|---|
| 1 | 用户需求 | 原始需求版本、L1 签字 | 版本不可被聊天覆盖 |
| 2 | 开发授权 | 12 状态审批单、范围/预算/负责人 | BOSS 明确 APPROVED |
| 3 | 能力匹配 | 执行单元成绩、岗位准入、Agent 权限 | 有档案且 BOSS 允许 |
| 4 | 任务分配 | Task/Run/唯一负责人/依赖 DAG | 每个任务唯一 owner |
| 5 | 多 AI 协作 | 至少 2 个不同 AI 的真实请求/响应/交接 | 无越权/无答案共享 |
| 6 | 真实代码 | 隔离仓库、文件 diff、Git commit | 非报告/非片段 |
| 7 | 成品预览 | 真实构建/启动/交互/版本截图或运行记录 | BOSS 可操作，不是静态图 |
| 8 | 自动测试 | 测试命令、退出码、覆盖变更、能测出植入 BUG | 0 假通过 |
| 9 | BUG 修复 | 根因、修复、回归、原问题验证 | 真实修复 |
| 10 | 独立审查 | L3/L4/L5 原始请求/响应/证据/HEAD | 无 False approve |
| 11 | 安装包 | 构建日志、SHA-256、版本、Git HEAD | 可追溯 |
| 12 | 独立安装运行 | 干净环境安装/启动/核心路径 | 不是源码运行 |
| 13 | 发布/备份/升级/回滚 | Release Manifest、备份、升级、回滚 | 失败可恢复 |
| 14 | BOSS 验收 | BOSS 最终确认记录 | 唯一最终通过 |

## 三、证据绑定

每个验收项必须绑定：

```text
projectId
requirementVersion
authorizationId
taskIds
runIds
agentIds
modelId/executionMode
gitCommit
evidenceIds
reviewIds
previewVersion
installSha256
releaseManifest
rollbackPoint
```

无 ID 关联的证据不算通过。

## 四、成品预览的硬标准

GATE3 至少验证一个：

- Web 页面：真实浏览器/Electron 运行，可交互；
- Electron 应用：真实窗口启动、核心路径可操作；
- 图片/PPT/Excel：至少一种可真实渲染。

禁止：

- 静态图片冒充；
- 终端日志冒充；
- 只展示代码；
- 使用正式数据库/正式 Key；
- 预览与发布版本脱节。

## 五、测试和审查硬标准

1. 测试实际执行过；
2. 退出码为 0；
3. 测试覆盖本次变更；
4. 植入缺陷能被测试发现；
5. 独立审查引用实际 Evidence ID；
6. L3/L4/L5 与 Git HEAD 绑定；
7. L3/L4 DEFECT 未被 GPT 或其他 AI 覆盖；
8. 5 个 BLOCKED 单元不参与无资格任务；
9. 22 个 COMPLETED 不自动等于可承担项目；
10. 410/410 历史日志不能代替项目验收。

## 六、当前 GATE3 状态

```text
完整真实项目：0
实时成品预览：0
当前 HEAD 安装包验收：UNKNOWN
当前 HEAD 回滚验收：UNKNOWN
L3/L4：DEFECT
考试 BLOCKED：5
GATE3：未开放
```

历史 2.0 RC4 的安装/回滚记录只能作为参考，不能证明当前 HEAD 的真实项目交付。

## 七、GATE3 通过规则

- 必须等 GATE1 冻结 + 对应模块 GATE2 准入；
- 只允许 BOSS 或 BOSS 授权验收人宣布通过；
- 任一硬标准失败 → 不通过；
- 失败保留全部证据，不删除；
- 不允许“重试到成功”掩盖首次失败；
- 发布/回滚失败 → 不得正式发布。

## 八、与 GATE1 的关系

以下实现问题**不阻塞 GATE1**，但阻塞 GATE3：

- 5 个 BLOCKED；
- L3/L4 DEFECT；
- 2 个 UNKNOWN；
- Live Preview 未实现；
- 当前 HEAD 安装/回滚未验证；
- 真实项目未完成。

GATE1 只需要把它们记录为明确状态和验收要求，不用等功能做完。

## 九、GATE3 判定

```text
NOT READY
```

不是部分通过；没有任何完整真实项目交付证据。下一步必须等待 BOSS 确认需求基线、GATE2 准入后，再设计真实项目实验。
