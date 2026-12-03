# 迁移历史补齐

日期：2026-12-02

## 已补

- runs → task_runs
- testResults → test_results
- reviews → reviews
- migration_records 记录 run/testResult/review
- 缺失 task/agent 映射写入 issues，不静默伪造

## 样本结果

```text
projects 15
agents 256
tasks 128
dependencies 133
runs 123
testResults 81
reviews 81
迁移 task_runs 123
test_results 78
reviews 81
回滚 projects 0
源 JSON 不变
```

## 未完成

- messages/events/usage 未迁移（fixture 无对应结构）。
- 正式 2.2.85 数据未迁移。
- 迁移中断恢复未测。

## 测试

Multi3 52/52，旧回归 436/436。

## 消息迁移

- messages → conversations/chat_messages。
- request_id legacy:<id> 防重复。
- 缺失项目写 issues。
- 测试：1 条 legacy hello 迁移成功。
