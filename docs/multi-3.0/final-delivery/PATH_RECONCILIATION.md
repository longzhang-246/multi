# 路径与 HEAD 对账

## 提交关系（已用 `git merge-base --is-ancestor` 核对）

```text
a586053  独立审查基线
0f29354  上一轮证据
d16a1d9  整改代码（P1-07 replace 测试）
731c742  整改报告
5375a9a  报告+EVIDENCE 绑定
5cf6023  test-runner worker pid 回填
66c3955  R9 restart stale-close 修复 + 最终 E2E JSON
7dafa3e  最终报告 HEAD/P2 更新
```

当前交付以 `66c3955` 为代码 HEAD、`7dafa3e` 为报告提交，最终交付文档提交随后生成。  
所有提交均为 `d16a1d9 → 731c742 → 5375a9a → 5cf6023 → 66c3955 → 7dafa3e` 的线性后代，没有 reset/clean/覆盖其他开发者 WIP。

## 源码归档对应

```text
SOURCE_ARCHIVE.zip = git archive <最终交付提交>
```

包含：

```text
src tests dashboard scripts plugins native package*.json tsconfig .gitignore README
final-delivery 文档
```

`native/plugin-sandbox/Launcher.cs` 已纳入，源码包可从源码重建沙箱。

## 旧证据与最终证据

- `docs/multi-3.0/gpt-remediation-batch3/EVIDENCE_FINAL`：上一轮整改证据，MANIFEST head 为 d16a1d9；保留不删除。
- `docs/multi-3.0/final-delivery`：本轮最终交付，MANIFEST/SHA 对应 66c3955，包含最终测试日志与当前源码。
- 旧证据不作为最终结果；最终以 `final-delivery/MANIFEST.json` 和 `SHA256SUMS.txt` 为准。

## 核对结果

```text
代码/报告/证据提交线性一致
工作区最终保持干净
正式 2.2.85/数据库未修改
```
