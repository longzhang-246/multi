# 最终基线对账（c9a660c）

## 提交链

```text
a586053  审查基线
0f29354  上轮证据
d16a1d9  上轮整改代码
731c742  上轮报告
5375a9a  上轮证据封存
5cf6023  test-runner worker pid
66c3955  R9 restart 守卫
7dafa3e  报告更新
c9c5eda  上轮最终文档
22a11d9  上轮证据封存
b2fbdca  本轮 P0/P1 代码（测试完成证明、运行时身份、Worktree、MCP pin）
dc9f5c6  pricing 身份凭证测试
c9a660c  本轮 E2E JSON
```

全部为线性后代；无 reset/clean/覆盖其他 WIP。

## 源码归档

```text
SOURCE_ARCHIVE.zip = git archive c9a660c
```

包含 `src/tests/dashboard/scripts/plugins/native` 与最终文档；`native/plugin-sandbox/Launcher.cs` 在包内。

## 证据对应

```text
代码 HEAD：c9a660c
最终报告：FINAL_REMEDIATION_REPORT.md
测试日志：KEY_TEST_LOGS/
UI JSON + 日志：同一轮 E2E（b15b59da）
```

旧 `gpt-remediation-batch3/EVIDENCE_FINAL` 与 `final-delivery` 保留为历史，不再作为本轮最终结果。最终以本目录 `MANIFEST.json`/`SHA256SUMS.txt` 为准。
