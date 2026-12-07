# P3-08-05 质量控制

## 流程

```text
Planner → Developer → Independent Reviewer → Fixer → Tester → Integrator
```

已有：

- Developer 不能是 Reviewer；
- 优先不同 Provider；
- Reviewer 读取真实 Git diff；
- findings severity；
- Critical/High 不能通过；
- Review 失败创建 Fixer；
- Fixer 后重新 Review/Test；
- 最大修复次数进入人工审批；
- Integrator 重新运行真实测试；
- Review + Test 通过才合并。

## 真实证据

- 双模型并行：DeepSeek ↔ Qwen 双向 cross_model；
- Qwen Reviewer 校准后通过；
- Qwen 历史 Fixer 闭环 `qwen-commander-review-final`；
- P2/Qwen 真实安全错误发现与修复。

## 未完成

- 独立“Final Reviewer”是现有 Integrator 门禁的一部分，没有单独 AI Final Reviewer；
- Codex Reviewer 未真实运行；
- 三模型复核 Blocked。
