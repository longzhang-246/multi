# Q003-R3 实施：第一阶段 Evidence Collector 检查报告

- 分支：`feature/q003-r3-review-evidence`
- 基线：`0a80049`
- 日期：2026-11-29
- 状态：**第一阶段完成，等待 GPT 总架构评估后再进入 L2**
- 未修改正式版、正式用户数据，未改动 `independent-review.ts` 主审查机制
- 本阶段未发起真实付费 Provider 调用

## 一、交付代码

新增：

```text
src/core/review-evidence-types.ts
src/core/review-evidence-collector.ts
tests/review-evidence-collector.test.ts
```

## 二、ReviewEvidencePacket

证据包必须由程序生成，包含：

```text
schemaVersion
taskId
repositoryId
reviewId
commitHash
repositoryPath
requirement
acceptance
gitStatus
gitDiff
changedFiles
testFiles
testCommand
testExitCode
testOutput
buildCommand
buildExitCode
buildOutput
buildStatus
evidence[]
createdAt
```

每条 `ReviewEvidenceRecord`：

```text
evidenceId
kind
taskId
repositoryId
reviewId
commitHash
path
startLine
endLine
sha256
content
exitCode
metadata
```

证据 ID：

```text
ev_<sha256(kind|taskId|repositoryId|reviewId|commitHash|path|range|contentHash|testName|exitCode)>
```

## 三、Collector 行为

`collectReviewEvidence()` 自动执行：

1. 校验仓库目录是 Git worktree root；
2. `git rev-parse HEAD`；
3. `git status --short`；
4. `git diff`；
5. changed files；
6. 读取代码文件并生成代码切片；
7. 计算文件/切片 SHA-256；
8. 发现测试文件；
9. 执行测试命令，记录退出码、stdout/stderr；
10. 执行构建命令，记录退出码和输出；
11. 写入验收标准证据；
12. 生成 repository/git status/git diff/changed file/code slice/test file/test output/build output/acceptance 证据记录。

执行命令使用 `spawnSync` + `shell:false`，避免 shell 注入；测试子进程会清除 `NODE_TEST_CONTEXT`，防止在测试运行器内嵌套运行。

## 四、测试结果

```text
tests/review-evidence-collector.test.ts
5/5 通过
```

覆盖：

| 测试 | 结果 |
|---|---|
| 真实 Git/HEAD/diff/change file/代码切片/哈希/测试/构建证据 | 通过 |
| 失败测试的退出码和输出不被伪装成成功 | 通过 |
| 非 Git 仓库和路径逃逸拒绝 | 通过 |
| 相同输入 evidence ID 确定性 | 通过 |
| HEAD 变化使代码切片 evidence ID 变化 | 通过 |

构建：

```text
tsc -p tsconfig.json：通过
```

全量回归：

```text
384/384 通过
```

## 五、当前边界

本阶段只完成 L1：

```text
L1 Evidence Collector：已实现
L2 Evidence Resolver：未实现
L3 Independent AI Review：未接入
L4 Adversarial Review：未整改
L5 Programmatic Gate：未接入新证据包
```

尚未完成：

- 证据 Resolver 的路径/行号/哈希/测试名验证；
- AI 只引用 evidenceId 的协议改造；
- N/A 程序化适用性建议；
- 伪造 evidence、过期 HEAD、跨仓库证据拒绝测试；
- Qwen/GPT 真实调用；
- 基准指标重建；
- GPT 对抗 Prompt 编码修复。

## 六、下一步

```text
L2 Evidence Resolver
  - evidence_id 存在
  - 仓库路径正确
  - 文件属于变更范围
  - 行号真实
  - 文件哈希匹配
  - Git HEAD 一致
  - 测试名称真实
  - 退出码一致
  - 任务归属正确
  - 证据未过期
```

L2 完成并通过本地伪造/过期/跨仓库测试后，再进入 L3/L4/L5 和真实 Provider 验收。

## 七、Git 与工作区

```text
分支：feature/q003-r3-review-evidence
基线：0a80049
本阶段提交：见最终 Git log
全量回归：384/384
工作区：提交后 clean
```

Q003、Q003-R1、Q003-R2 原始证据保留，未删除旧基准。
