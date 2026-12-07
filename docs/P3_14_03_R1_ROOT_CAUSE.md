# P3-14-03-R1 DeepSeek → GPT 根因

## 原始失败

GPT 返回：

```json
{"files":[{"path":"src/greeting.js","content":"\u0000"}]}
```

OpenAI Provider 解析 JSON 后直接 `ctx.tools.writeFile`，将 NUL 写入 worktree，测试失败。

## 根因

1. JSON 解析成功不等于文件内容有效；
2. 写入前没有统一内容校验；
3. NUL 没有被拒绝，也没有保留原文件；
4. Provider 失败没有明确 `file_validation` 错误类型；
5. 接管链没有对内容校验失败做有限重生成。

## 修复原则

**不删除 NUL 后继续。**  
校验失败必须：

- 不写入；
- 保留原文件和 diff；
- 返回 `file_validation`；
- 允许有限重生成/备用模型；
- 记录原始响应与拒绝原因。

## 本次结果

- 校验器拒绝 NUL；
- GPT 有限重生成 2 次仍返回 NUL；
- 目标 `src/greeting.js` 保持原始未实现内容；
- 任务 Failed，无 commit；
- DS→GPT 仍 **FAILED**，不能标记通过。

证据：

- `docs/evidence/failover-deepseek-to-openai-r1-summary.json`
- `docs/evidence/failover-deepseek-to-openai-r1-report.json`
- `docs/evidence/failover-deepseek-to-openai-r1-run.txt`
- `docs/evidence/failover-deepseek-to-openai-r1-openai-response.json`
