# P3-14-02-R4 Codex 状态审计

## 结论

**Codex 未进入自动调度。**

## 实测

```text
CLI: codex-cli 0.166.0-alpha.6
Executable: C:\Users\user\AppData\Local\OpenAI\Codex\bin\a159911ff70742e9\codex.exe
Login: Logged in using ChatGPT
Server status: Online
Quota: unknown
```

PowerShell `codex` shim 被 ExecutionPolicy 阻止，但底层 `codex.exe` 可执行；服务端 Provider 使用 exe。

## 能力

| 能力 | 状态 |
| --- | --- |
| CLI 执行 | REAL_PASS（--version） |
| 登录/认证 | REAL_PASS（ChatGPT） |
| 可查询 quota | 否 / unknown |
| Developer | Provider 实现 `codex exec` |
| Reviewer | 未实现（无 review 方法/无 aiReviewers 注册） |
| 独立 Worker | 否（未接入 WorkerHost） |
| 自动选择 | 禁止（quota unknown） |

`ModelRegistry` 的 capabilities 将所有角色标为可用，但实际只有 Developer 执行路径；Reviewer/Worker 属声明过度，后续需 P3-14-03 修正。

## 安全

- quota unknown；
- 不自动调用；
- 不参与 Consensus；
- 不影响 Qwen/DeepSeek/GPT Key；
- 不把 Codex 计入可用模型。
