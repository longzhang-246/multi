# P3-14-03-R1 文件写入保护

## 新增

`src/core/file-content-validator.ts`

校验：

- 路径必须为相对路径，禁止穿越/绝对路径；
- 必须在 task.fileClaims 中；
- 文本协议拒绝二进制扩展名；
- 拒绝 U+0000 NUL；
- 拒绝孤立 surrogate（非法编码）；
- 拒绝 U+FFFD 替换字符（疑似编码/截断损坏）；
- 拒绝空内容覆盖非空已有文件；
- 拒绝超过 2MB 的文本内容；
- 保留原文件和 Git diff。

## OpenAI Provider

在 `writeFile` 前调用：

```ts
validateTextFileEdit({
  path, content,
  existingContent,
  existingExists,
  allowedPaths: task.fileClaims,
});
```

失败返回：

```text
errorCode = file_validation
retryable = true
```

不会写入目标文件，也不会删除 NUL 后继续。

## 有限重生成

`real-failover-matrix.js` 的 `RetryValidation`：

- 第一次 `file_validation` 后重生成一次；
- 仍失败则交回 Orchestrator/接管；
- 不无限重试。

## 二进制

文本 JSON 协议不支持二进制；二进制文件必须走独立二进制协议，当前明确拒绝，不做静默转换。

## 单测

`tests/file-content-validator.test.ts` 5/5：

- NUL 拒绝；
- 空覆盖拒绝；
- 二进制拒绝；
- 路径穿越拒绝；
- 合法文本通过。

全量测试：**102/102**。
