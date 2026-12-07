# P3-09-05 独立 Final Reviewer

## 实现

`AutonomousOrchestrator.finalReview`：

- Developer/Cross Review/Fixer/Tester 之后执行；
- 最后 Developer Provider 不能是 Final Reviewer；
- 优先不同 Provider；
- 构造 Final Review task，`fileClaims` 覆盖所有完成任务的修改文件；
- 读取整个最终 diff；
- 检查测试；
- `findings`；
- Critical/High 阻止；
- 写入 `Review.final=true` 和 `purpose=final-reviewer` usage；
- 失败则阻止 Integrator。

## 真实结果

双模型并行 final review：

```text
finalReview.passed = true
reviewerProvider = deepseek
reviewerModel = deepseek-chat
findings = 4 (Low/Medium)
integration.commit = 0023dfcc7a3a8d823685b856e57e95a4abbb7363
```

证据：

- `docs/evidence/qwen-deepseek-parallel-final-review-report.json`
- `docs/evidence/qwen-deepseek-parallel-final-review-summary.json`

首次 Final Review 曾因用最后一个任务的 fileClaims 审查全工程 diff 而误判越界；已修复为 Final Review task 覆盖全部修改文件，并重跑通过。

## 限制

- 若没有独立 Provider，明确 Blocked；
- Codex Final Reviewer 未真实运行。
