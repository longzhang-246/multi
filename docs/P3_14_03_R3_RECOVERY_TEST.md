# P3-14-03-R3 恢复测试

## 全部候选失败

场景：DeepSeek 与 Qwen 都被注入持续失败。

结果：

```text
task status = Blocked
commit = 无
worktree = 保留
handoffs = deepseek / qwen 各一次
```

未发生：

- 无限重试；
- 无限切换；
- 重复 commit；
- 伪造 Completed；
- 删除 Worktree。

## 模型拒绝

```text
task status = Blocked
commit = 无
worktree = 保留
```

## 其他异常

空响应/429/500/502/503/离线/非法 JSON/截断：

- 有限接管；
- 目标 Qwen 真实完成；
- 测试/Review/Final/Integrator 通过；
- commit 已保存。

## 其他无依赖任务

**NOT_RUN**：本轮异常矩阵为单任务，没有并行第二个安全任务验证隔离。

## 预算

每任务 usage 由 Store 记录；费用 unknown；没有无限重试。

## 文件校验

NUL/空覆盖/二进制/路径穿越仍由 `file-content-validator` 拒绝，未回退。
