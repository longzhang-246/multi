# Batch 2 AI 系统报告

日期：2026-12-02  
状态：**未完成真实 AI 接入**

## AI-01 大脑协议

已有：

- `BrainService.propose()` 只能提案
- 需求冻结/Plan 审批/激活需 BOSS 审批
- 聊天服务不修改需求

未完成：

- 没有真实“理解需求→提问→基线→Plan→分工”的模型协议。
- 没有真实大脑输出的任务负责人/依赖/验收强制校验链。
- 没有更换大脑的 A/B 测试。

## AI-02 成员考试/权限

已有：

- Agent/role/exam/permissions
- 考试 5 题，80 分通过
- 未考试不能执行/审查
- 分配检查 project agent + 负载

未完成：

- 完整能力档案（模型版本、开发/测试/审查/文档分项成绩、历史版本）
- 真实题库
- 成员更换后权限历史

## AI-03 Provider 接口

已有：

- `provider-runtime.ts` 包装现有 Provider
- health/auth 检查
- RuntimeExecutor 超时/结果
- ScriptedProvider 实测

未完成：

- 真实 GPT/DeepSeek/Codex 付费调用
- 流式输出
- 取消
- 真实 token/费用
- 文件修改回传 E2E

## 结论

```text
AI-01：IN_PROGRESS
AI-02：IN_PROGRESS
AI-03：IN_PROGRESS
真实 AI：0
```
