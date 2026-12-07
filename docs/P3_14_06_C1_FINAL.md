# P3-14-06-C1-FINAL 四模型执行与成本闭环

## 状态

**PARTIAL**

本轮完成 Planner 真实 localhost TCP HTTP 验收。  
Codex CLI 子进程端到端与生产 Fallback 未实现，因此 C1 仍不能 APPROVED。

## Planner 真实 HTTP

新增 `tests/cost-planner-http.test.ts`：

- 本地真实 `http.createServer`，随机端口；
- 真实 `fetch` 到 `127.0.0.1`；
- 真实 `DeepSeekPlanningClient` / `DeepSeekPlanner`；
- 真实 `AutonomousOrchestrator.run()`；
- 服务器收到 `POST /chat/completions`；
- 请求体包含 goal 与 model=deepseek-chat；
- 返回计划后 Orchestrator 继续；
- Usage：provider=deepseek、model=deepseek-chat、input=7、output=3、total=10、purpose=ai-planner、requestId/attemptId。

结果：1/1 PASS。

## Codex CLI

**NOT_RUN**

未实现临时 OS 可执行程序，未验证进程启动、参数、cwd、stdout/stderr、退出码、超时、取消、清理和 Usage。  
没有用 HTTP mock 冒充 CLI。

## 生产 Fallback

**NOT_IMPLEMENTED**

仍缺少执行失败后的真实切换、错误分类、最大次数、已尝试集合、A→B→A 循环保护、fallback 记录与最终 Usage 归属。

## Usage 幂等

已有通过：
- requestId+attemptId 持久化去重；
- 新 attemptId 独立；
- 重启后仍去重；
- unknown 不写 0 成本。

## 四模型

| 模型 | 本地 Adapter | 执行/预算 | 外部 API |
| --- | --- | --- | --- |
| DeepSeek | PASS | Planner PASS / Developer PARTIAL | NOT_RUN |
| GPT | PASS | PARTIAL | NOT_RUN |
| Codex | NOT_RUN | PARTIAL | NOT_RUN |
| Qwen | PASS | PARTIAL | NOT_RUN |

## 测试

专项 Planner TCP：1/1 PASS。

串行全量：

```text
# tests 194
# pass 194
# fail 0
```

默认并行：

```text
# tests 194
# pass 193
# fail 1
```

唯一失败仍是冻结的 Orchestrator create 超时，不是本功能。

## 文件

- `tests/cost-planner-http.test.ts`
- `docs/evidence/c1-final-serial.txt`
- `docs/evidence/c1-final-default.txt`

未修改生产代码、Store、AuditContext、Lease、ProjectLog、R26 或默认并发配置。

## 未完成

- Codex CLI 进程 e2e；
- 生产 Fallback 全场景；
- 外部四模型 API；
- Dashboard 浏览器实测；
- C1 最终审批。

不合并 main，不进入 C2/C3。
