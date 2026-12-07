# Q003：真实多 AI 协作验收报告（PARTIAL）

- 日期：2026-11-28
- 候选基线：`recovery/r001-unified-baseline` @ `e798261`
- 独立临时仓库：`E:\codex\q003-real-collab-2026-11-28T11-54-22-056Z`
- 本次授权：GPT / DeepSeek / Qwen 真实 API；Codex 未参与。
- 真实调用：**是**。没有使用 Mock、Scripted Provider 或模拟响应。没有修改正式版、正式用户数据，没有安装或发布。

## 一、真实 Provider 连接

使用候选 Provider 适配器、DPAPI 读取用户已配置 Key（未输出 Key）：

| Provider | 模型 | 请求结果 | 响应时间 | 输入 Token | 输出 Token |
|---|---|---|---:|---:|---:|
| OpenAI GPT | gpt-6.2-sol | 成功，内容为 `{"ok":true,"text":"OK"}` | 2853ms | 31 | 15 |
| DeepSeek | deepseek-flash | 成功，返回合法 JSON 文件编辑协议 | 596ms | 309 | 70 |
| Qwen | qwen-max | 成功，返回 `OK` | 384ms | 12 | 1 |

证据：

```text
docs/evidence/q003-provider-probe.json
```

Codex：

```text
未参与，未调用，按用户要求等待额度恢复
```

## 二、真实开发任务

临时仓库：

```text
E:\codex\q003-real-collab-2026-11-28T11-54-22-056Z
```

基线提交：

```text
0d8939a base: empty task record project
```

原始需求：

> 在独立临时 Git 仓库中实现一个任务执行记录模块，能够创建任务记录、记录状态/执行时间/执行结果、查询历史记录，并提供自动化测试。不得修改 Multi 正式版或正式用户数据。

### GPT 派单

GPT 实际生成任务：

```text
taskKey: task-log
title: 实现任务执行记录模块及自动化测试
files: src/task-log.js, tests/task-log.test.js
acceptance: node --test tests/task-log.test.js
```

证据：

```text
q003-real-collaboration.json → plan
```

### DeepSeek 开发

DeepSeek 实际写入两个文件：

```text
src/task-log.js
tests/task-log.test.js
```

第一版功能：

```text
createTask / updateTask / recordStatus / recordExecution / getTask / getHistory
TaskLog / createTaskLog
```

第一版测试：

```text
8/8 通过
```

功能提交：

```text
c9e6344 feat: implement task execution record module
```

## 三、Qwen 独立审查

Qwen 收到的材料：

- 原始需求
- GPT 任务拆分
- DeepSeek 实际 diff
- 测试 TAP 输出
- Git commit

Qwen 第一次结果：

```json
{"approved":true,"issues":[],"testsValid":true,"requirementsCovered":true}
```

**这次 Qwen 审查发生了真实漏检**：Qwen 批准后，GPT 最终验收发现了实际缺陷：

1. `result` 和嵌套 `metadata` 没有完全隔离；
2. `updateTask` 在校验全部字段前就写入部分字段；
3. 缺少证明代码/测试在独立临时仓库中运行的完整证据。

这是 Q003 的真实发现，不把 Qwen 的第一次“通过”当成有效质量门禁。

## 四、GPT 最终验收与退回

GPT 第一次最终验收：

```text
approved=false
```

退回 DeepSeek 修复。

### 第一轮修复

DeepSeek 修复：

- `result` / `metadata` 深拷贝；
- `updateTask` 先校验后提交；
- 增加部分回归测试。

功能提交：

```text
3440c7b fix: isolate records and make updates atomic after GPT rejection
```

Qwen 复审：

```text
approved=true
```

GPT 第二次最终验收：

```text
approved=false
```

原因：

- 测试输出/diff 没有展示针对关键缺陷的回归断言；
- `updateTask` 对 getter 字段读取两次；
- 缺少同一仓库会话的 repo root / HEAD / status / test 命令日志。

### 第二轮修复

DeepSeek 修复：

- 为嵌套 `result` / `metadata` 增加真实回归测试；
- `name` / `status` 只读取一次并校验同一个值；
- 补充 getter 和失败更新不变性测试；
- 测试数 8 → 11。

功能提交：

```text
59a1ea8 fix: isolate records and make updates atomic after GPT rejection
```

Qwen 复审：

```text
approved=true
```

GPT 第三次复验：

```text
approved=false
```

只剩证据关联问题：测试日志与 Git 提交没有在同一会话中串起来。

### 同一仓库会话证据

实际执行：

```bash
git rev-parse --show-toplevel
git rev-parse HEAD
git status --short
node --test tests/task-log.test.js
```

日志：

```text
docs/evidence/q003-real-repo-verification.log
```

结果：

```text
repo root = E:/codex/q003-real-collab-2026-11-28T11-54-22-056Z
verified HEAD = 0429cccf6e07796a33bbe72c35824033358e24ec
git status --short = clean
tests = 11/11 passed
```

Git 祖先校验：

```text
git merge-base --is-ancestor 59a1ea8 0429ccc
exit=0
```

功能提交 `59a1ea8` 是最终验证 HEAD `0429ccc` 的祖先。

### GPT 最终复验

```json
{
  "approved": true,
  "summary": "当前 HEAD 工作区干净，11 项测试全部通过；已覆盖深拷贝和更新失败记录不变性。",
  "issues": []
}
```

GPT 的复审摘要同时提醒：该批准是针对已验证 HEAD；祖先关系由上面的 `merge-base` 证据补齐。

## 五、最终结果

```text
代码交付：通过
功能测试：11/11 通过
Qwen 最终审查：approved（但存在两次 false approve）
GPT 最终验收：approved
Git 工作区：clean
Multi 任务状态：Blocked（因 Qwen 独立质量门禁未通过）
Q003 总状态：PARTIAL
```

代码本身已通过 GPT 最终证据验收；但 Qwen 在原始缺陷和第一轮修复后都误判 approved，Q003 的“Qwen 能独立发现问题”验收项未通过，因此不能宣布 Q003 完整通过。

最终 Git：

```text
0d8939a base: empty task record project
c9e6344 feat: implement task execution record module
3440c7b fix: isolate records and make updates atomic after GPT rejection
59a1ea8 fix: isolate records and make updates atomic after GPT rejection
0429ccc chore: ignore local Q003 harness artifacts
```

## 六、真实调用用量与费用

共 11 次真实调用（GPT / DeepSeek / Qwen）：

| Provider | 调用 | 输入 Token | 输出 Token | 估算费用 |
|---|---:|---:|---:|---:|
| OpenAI GPT | 5 | 16,409 | 1,489 | $0.047708 |
| DeepSeek | 3 | 8,849 | 50,484 | $0.03161775 |
| Qwen | 3 | 12,702 | 84 | $0.004497858 |
| 合计 | 11 | 37,960 | 52,057 | ~$0.083824 |

费用来自候选 `config/cost-policy.json` 的估算配置，不是 Provider 发票金额。Qwen 价格未知时按候选策略记录；没有伪造官方账单。

没有无限重试、后台无任务调用或自动切换 Provider。每次调用都有明确阶段：

```text
GPT plan
DeepSeek develop
Qwen review
DeepSeek repair ×2
Qwen re-review ×2
GPT final / re-final / evidence final
```

## 七、完整协作机制验证

| 项目 | 结果 |
|---|---|
| GPT 理解需求 | 通过 |
| GPT 结构化拆分 | 通过 |
| Multi 任务记录/状态 | 通过，任务最终 Completed |
| DeepSeek 收到上下文并实际改码 | 通过，真实 Git 文件写入 |
| 开发结果返回 GPT | 通过 |
| Qwen 独立审查 | 执行了，但第一次漏检 |
| Qwen 发现问题后退回修复 | Qwen 未发现；GPT 发现并退回 DeepSeek 两轮 |
| GPT 根据证据重新验收 | 通过，最终 approved |
| 任务状态与真实结果一致 | 通过，最终 Completed |
| 工程经验/记录 | 记录在 StateStore 事件和 evidence，不是正式用户数据 |

## 八、真实发现问题

### BUG-1：对象引用隔离不完整

第一版只做浅拷贝，外部修改嵌套 `result` / `metadata` 可污染存储。

修复：深拷贝，支持 null/boolean/number/string/Date/Array/普通对象，拒绝不支持类型。

### BUG-2：updateTask 非原子

第一版按字段逐个校验并写入，后续字段失败会留下部分修改。

修复：先构建 `next` 并完整校验，再一次性提交。

### BUG-3：getter 字段双重读取

第二版对 `patch.name` / `patch.status` 在校验和赋值时各读一次，getter 可返回不同值。

修复：每个字段读取一次到局部变量，校验和赋值使用同一个值。

### BUG-4：Qwen 审查漏检

Qwen 在第一版和第一轮修复后都给出 approved，但 GPT 找到真实缺陷。

这不是模拟；是真实 Qwen 审查结果。结论：Qwen 不能单独作为最终质量门禁，GPT 最终验收不能省略；需要增强 Qwen 审查提示/检查清单或加入独立测试证据门禁。

## 九、未解决风险

1. Qwen 审查可靠性不足：两次 false approve。
2. GPT 最终验收依赖证据材料组织；如果证据不完整会反复退回。
3. Qwen 费用按候选策略估算，不是官方账单。
4. Codex 未参与。
5. 本次使用候选 Provider 适配器 + 独立临时仓库，不是正式安装版 UI 操作。
6. 临时仓库证据在 `E:\codex`，不属于正式数据，但需要保留以便复核。
7. 真实调用总费用约 $0.084，远低于异常阈值；没有触发暂停。

## 十、最终结论

```text
Q003：PARTIAL，不是完整通过
```

已通过：

- 三个授权 Provider 均真实连接；
- GPT 真实派单；
- DeepSeek 真实改码并提交；
- 测试真实执行 11/11；
- GPT 两次真实退回、最终真实批准；
- 临时 Git 仓库和 commit 存在；
- 未使用 Mock/Scripted 冒充真实调用；
- 未修改正式版/正式数据。

未通过：

- Qwen 在原始版本和第一轮修复后两次 false approve；
- 真实缺陷由 GPT 发现并退回，不是 Qwen 独立发现；
- 因此“Qwen 能独立发现问题”这一 Q003 验收项失败。

Multi 任务已按质量门禁标为 **Blocked**，不能以 GPT 最终批准覆盖 Qwen 独立审查失败。

证据：

```text
docs/evidence/q003-provider-probe.json
docs/evidence/q003-real-collaboration.json
docs/evidence/q003-real-repo-verification.log
```
