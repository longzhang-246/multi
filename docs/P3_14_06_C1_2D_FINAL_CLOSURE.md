# P3-14-06-C1-2D 最终闭环结果

## 状态

**PARTIAL**

本轮完成 Planner 预算的真实 Orchestrator 阻断验收。  
Codex CLI 进程端到端与生产 Fallback 未完成，不能申请 C1 APPROVED。

## Planner 真实入口

新增 `tests/cost-planner-integration.test.ts`：

- 真实 `AutonomousOrchestrator.run()`；
- AI Planner 模式；
- DeepSeek 当日预算耗尽；
- `CostPolicy.canCall` 在 `aiPlanner.plan()` 前阻断；
- 断言 Planner 调用次数为 0；
- 报告 blockedReason 为 `Planner budget blocked`。

结果：1/1 PASS。

未完成：
- Planner 正常调用与 Usage 归属；
- Planner 自动路由/手动锁定；
- 本地 Mock Planner HTTP 服务。

## Codex CLI

**NOT_RUN**

未实现临时可执行程序，未验证参数/工作目录/stdout/stderr/退出码/超时/取消/Usage。

## 生产 Fallback

**NOT_IMPLEMENTED**

仍缺少执行失败后的真实 Provider 切换、错误分类、最大次数、循环保护和 attemptId。

## Usage 幂等

已有持久化去重通过：
- requestId + attemptId 重复 → 一条；
- 新 attemptId → 独立；
- 重启后仍去重；
- unknown 不写 0 成本。

未新增并发写入压力测试。

## 四模型

| 模型 | 本地 Adapter | 预算/路由 | 外部 API |
| --- | --- | --- | --- |
| DeepSeek | PASS | PASS | NOT_RUN |
| GPT | PASS | PARTIAL | NOT_RUN |
| Codex | NOT_RUN | PARTIAL | NOT_RUN |
| Qwen | PASS | PASS | NOT_RUN |

## 测试

专项 Planner：

```text
# tests 1
# pass 1
```

串行全量：

```text
# tests 192
# pass 192
# fail 0
```

默认并行：

```text
# tests 192
# pass 192
# fail 0
```

默认并行本次通过，但冻结中的 create 超时仍为 ROOT_CAUSE_PARTIAL。

## 修改文件

- `tests/cost-planner-integration.test.ts`
- `docs/evidence/c1-2d-serial.txt`
- `docs/evidence/c1-2d-default.txt`

未修改生产代码；未修改 AuditContext/Lease/ProjectLog/R26。

## Git

```text
branch = p3-14-06-c1-2d-final-closure
HEAD = 待提交
main = db227ca
```

## 未完成

- Planner 正常调用/Usage 归属/自动路由/手动锁定测试；
- Codex CLI 进程 e2e；
- 生产 Fallback；
- 外部 API；
- Dashboard 浏览器实测；
- C1 仍 PARTIAL。
