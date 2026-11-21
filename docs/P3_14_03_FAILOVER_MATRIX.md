# P3-14-03 六向 Failover Matrix

## 真实结果

| 方向 | 结果 | Commit |
| --- | --- | --- |
| DeepSeek → Qwen | **REAL_PASS** | e619b7d |
| DeepSeek → GPT | **FAILED** | 无 |
| Qwen → DeepSeek | **REAL_PASS** | 77b35f8 |
| Qwen → GPT | **REAL_PASS** | 2a90e39 |
| GPT → DeepSeek | **REAL_PASS** | 77b9616 |
| GPT → Qwen | **REAL_PASS** | 615e9ad |

通过方向均完成：

```text
原 Provider timeout
→ 目标 Provider
→ 同 Worktree
→ 真实文件修改
→ 测试
→ Review
→ Final
→ Integrator
→ commit
```

## DeepSeek → GPT 失败

原因：

```text
GPT 备用 Developer 返回 JSON
files[0].content = "\u0000"
```

原始响应：

```text
openai-response.json:
{"summary":"...","files":[{"path":"src/greeting.js","content":"\u0000"}]}
```

测试失败，任务 Failed，无 commit。

这是真实失败，不标记通过。

## Token

```text
DS→Qwen    4 calls / 1933 in / 725 out
DS→GPT     2 calls / 511 in / 763 out
Qwen→DS    4 calls / 1304 in / 567 out
Qwen→GPT   4 calls / 1276 in / 547 out
GPT→DS     4 calls / 1367 in / 931 out
GPT→Qwen   4 calls / 1927 in / 1004 out
```

费用：unknown。

## 证据

- `docs/evidence/failover-{direction}-report.json`
- `docs/evidence/failover-{direction}-summary.json`
- `docs/evidence/failover-{direction}-run.txt`
