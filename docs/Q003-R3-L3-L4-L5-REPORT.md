# Q003-R3 第二阶段：L3/L4/L5 实施报告

- 基线：`e24ad0a`
- 分支：`feature/q003-r3-review-evidence`
- 日期：2026-11-29
- 结论：**L3/L4/L5 本地实现与测试通过；真实 Qwen/GPT 验收返回 BLOCKED，不宣布通过**
- 未修改正式版、正式用户数据；未使用 Mock 冒充真实 Provider

## 一、L3 独立审查

新增：

```text
src/core/review-l3.ts
```

协议：

```text
schemaVersion = 3
gitHead
reviewer
approved
confidence
issues / unknowns
checks[12]
```

每个 check 只能包含：

```text
item
applicable
status = PASS | FAIL | N/A | UNKNOWN
evidenceIds[]
applicabilityEvidenceIds[]
issues[]
reasoning
```

关键规则：

- AI 只能引用 Evidence ID；
- PASS 必须有真实 Evidence ID，且 Resolver 解析通过；
- FAIL 必须有 Evidence ID 和具体 issue；
- N/A 必须有程序提供的适用性建议和适用性 Evidence ID；
- UNKNOWN 永远不批准；
- 证据不足的 FAIL 不进入有效缺陷检出；
- 审查 HEAD 与 packet/context HEAD 不一致直接失效；
- 解析器禁止 path/file/startLine/endLine/codeEvidence/testEvidence/testResult 等自行编造字段。

程序适用性：

```text
suggestApplicability()
```

同步代码且需求未要求并发时，才建议 `async_concurrency = N/A`；其他 N/A 不成立。

## 二、L4 双 AI 交叉复核

新增：

```text
src/core/review-l4.ts
```

实现：

- 两位审查员使用同一独立 Prompt，但相互不共享结论；
- `Promise.all` 同时运行；
- 两位都能看到需求、证据 ID、代码/测试正文；
- 任何一方结论不覆盖另一方；
- 比较状态差异，产生冲突记录；
- 交叉复核员看到两位报告和完整证据正文后，检查漏检、错误批准、错误拒绝、证据错误；
- 交叉复核输出单独保存，不修改原始 review。

Prompt 编码：

- 修复了 `scripts/q003-r1-review-benchmark.js` 中 GPT 对抗 Prompt 的乱码；
- 在 benchmark 真实发送前调用 `assertUtf8Prompt(gPrompt)`；
- 真实 Provider 调用前对实际 Prompt 执行 UTF-8/中文/替换字符检查；
- 单元测试验证实际生成的中文 Prompt。

## 三、L5 程序化质量门禁

新增：

```text
src/core/review-l5.ts
```

判定：

```text
PASS
  两份审查均 COMPLETED
  Resolver 全部有效
  无 FAIL/UNKNOWN
  N/A 有程序依据
  无结论冲突
  交叉复核 COMPLETED 且无漏检/错误批准/证据错误
  testExitCode = 0
  AI approved 不作为唯一依据

BLOCKED
  证据无效/缺失
  超时/格式错误/空报告
  审查不完整
  UNKNOWN
  结论冲突
  交叉复核失败或报告问题
  HEAD 过期
  testExitCode 缺失

REJECTED
  双方/任一方有 Evidence-valid FAIL，且无未解决冲突
  测试实际退出码非 0
```

门禁重新执行 Resolver 和 L3 校验，不信任调用时的旧 validation。

## 四、本地测试

```text
L3/L4/L5 定向测试：9/9 通过
全量回归：401/401 通过
TypeScript 构建：通过
Electron 冒烟：通过
```

覆盖：

- 虚构 Evidence ID；
- 错误文件引用；
- 错误行号；
- 过期 HEAD；
- 文件变化；
- Qwen/GPT 错误批准模拟；
- 双方结论冲突；
- 超时；
- JSON 格式错误；
- 空审查；
- 正确实现被错误拒绝；
- 两个 AI 同时审查；
- 审查期间代码变化；
- 交叉复核漏检；
- AI approved=true 但证据/结论不一致。

## 五、真实 Provider 验收

真实调用（无 Mock）：

| Provider | 模型 | 阶段 | 输入 Token | 输出 Token | 耗时 | 估算费用 | 结果 |
|---|---|---|---:|---:|---:|---:|---|
| openai | gpt-6.2-sol | L3 独立审查 | 2,181 | 2,080 | 25.0s | $0.025162 | COMPLETED，但有 UNKNOWN |
| qwen | qwen-max | L3 独立审查 | 2,298 | 2,103 | 46.4s | $0.003689 | FORMAT_ERROR |
| openai | gpt-6.2-sol | L4 交叉复核 | 2,398 | 493 | 7.2s | $0.009726 | COMPLETED，但报告漏检 |

总计约：

```text
输入 6,877 Token
输出 4,676 Token
估算费用 $0.038577
```

最终 L5：

```text
decision = BLOCKED
reasons:
- first review FORMAT_ERROR
- second: UNKNOWN error_handling,boundary_conditions,out_of_scope_side_effects
- cross review reports missed findings
- UNKNOWN checks
```

Qwen 格式错误是真实输出：

```text
requirements_complete evidence fields invalid
```

Qwen 把 `evidenceIds` 写成逗号分隔字符串，而不是 JSON 数组；Parser 拒绝，没有被自动“修复”为通过。

GPT 第二位审查完成，但仍有 3 个 UNKNOWN；交叉复核报告漏检，因此 L5 不能 PASS。

## 六、关键结论

```text
L3：实现完成，真实 Qwen 输出未满足证据协议
L4：实现完成，交叉复核真实执行并报告漏检
L5：实现完成，真实结果 BLOCKED
Qwen：仍不能独立放行
GPT：可以完成审查，但本次也有 UNKNOWN，不能覆盖另一位审查员
```

没有把 Qwen format error 当作有效审查，也没有把 GPT completed 当作 PASS 的依据。

## 七、已知限制

1. 真实 Qwen 未能遵守 Evidence ID 数组格式；强化 Prompt 或格式修复仍可能违反“不能补造证据”。
2. 真实 GPT 审查存在 UNKNOWN，交叉复核也报告漏检；实际模型可靠性仍不足。
3. 交叉复核请求正文已包含完整证据，但本次证据文件只保存了第一/第二位请求正文和交叉响应，未单独保存交叉请求正文；后续应在调用结果中持久化。
4. L3/L4/L5 目前是生产模块 + 验收脚本，尚未接入 HTTP/UI 审查入口。
5. 没有密码学签名；Resolver 验证内容一致性，但无法防止拥有仓库写权限者重新生成整包证据。
6. 测试实际退出码来自 Collector 执行记录；L5 目前不重新运行测试。
7. 本次真实调用 Qwen/GPT 结果均为 BLOCKED，不满足最终 PASS 验收，需要后续重试/换模型/改进协议；不能降低门禁。

## 八、Git 与工作区

```text
基线：e24ad0a
本阶段提交：见最终 Git log
工作区：提交后 clean
```

原始证据：

```text
docs/evidence/q003-r3-l3-l5-real.json
docs/evidence/q003-r3-l3-l5-real.log
docs/evidence/q003-r3-l3-l5-tests.log
docs/evidence/q003-r3-l3-l5-full-regression.log
docs/evidence/q003-r3-l3-l5-build.log
docs/evidence/q003-r3-l3-l5-electron-smoke.log
```

Q003、Q003-R1、Q003-R2、Q003-R3 L1/L2 证据保留；正式版未修改。
