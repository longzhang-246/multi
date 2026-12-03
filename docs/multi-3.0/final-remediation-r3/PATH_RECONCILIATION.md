# 第三轮基线对账

## 提交

```text
22a11d9 上轮封存
e957158 第三轮 P0/P1 代码（嵌套测试树、身份 unspecified、插件 Worktree、进程 close、MCP 禁用）
```

当前代码 HEAD：`e957158`。  
工作区：干净。  
正式 2.2.85/数据库/配置：未修改。

## 源码归档

```text
SOURCE_ARCHIVE.zip = git archive <第三轮封存提交>
```

包含 `src/tests/dashboard/scripts/plugins/native`、最终报告和审计文档。`native/plugin-sandbox/Launcher.cs` 在包内。

## 证据对应

```text
代码：e957158
测试：Multi3 79/79、npm 413/413、E2E 28/28
E2E projectId：358bf115-af82-45ef-9c24-655fab6711fa
```

旧 `final-delivery`、`final-remediation` 保留为历史，最终以本目录 MANIFEST/SHA 为准。
