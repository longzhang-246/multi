# P3-14-03-R2 NUL 根因

## 原始证据

失败 `/v1/chat/completions` 响应：

```json
{
  "finish_reason": "stop",
  "message": {
    "content": "{\n  \"summary\": \"实现 formatGreeting...\",\n  \"files\": [{\"path\":\"src/greeting.js\",\"content\":\"\\u0000\"}]\n}"
  }
}
```

解析：

- API `content` 中是 **JSON 转义 `\u0000`**；
- 经 `parseJsonLoose`/`JSON.parse` 后变为 U+0000；
- `finish_reason=stop`；
- 无 refusal；
- 无截断；
- usage 正常；
- 文件原内容有效、无 NUL。

因此 NUL 来源是 **模型原始输出**，不是 Provider 转换或 JSON 解码器缺陷。Provider 的问题是**没有在写入前拒绝**，已由文件校验器修复。

## 缺失证据

两次请求的完整 Prompt **未被持久化**；`openai-response.json` 同一 artifact 被第二次请求覆盖，只保留最后一次响应。不能伪造两次请求内容。

## 为什么 Prompt 会诱导

旧 Prompt 只要求完整文件内容，没有禁止：

- NUL；
- `\u0000`；
- 占位符；
- 自检。

GPT 在 `json_object` 模式下输出了合法 JSON，但 content 是不可用 NUL。

## 修复方向

- 不删除 NUL；
- Prompt 明确禁止 NUL/占位符并要求自检；
- 文件校验兜底；
- 有限重生成；
- 真实 API 验证。
