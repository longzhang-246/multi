# 分阶段开发计划

> 版本：0.1.0 第一阶段
> 规则：每个阶段必须有可执行验收；没有日志/测试证据不得标记完成。

## 1. 里程碑

| 阶段 | 目标 | 状态 |
| --- | --- | --- |
| P0 | 环境审计、架构与风险报告 | 已完成（本轮） |
| P1 | 核心状态机/存储/调度器/Git worktree/真实测试链路 | ✅ 已实现并验证 |
| P2 | 两个 Agent 并行最小原型 + 证据包 | ✅ 已实现并验证 |
| P3 | Electron Dashboard（真实状态/日志） | ✅ 已实现并验证 |
| P4 | Codex/DeepSeek 真实 Provider 联调 | 阻塞（额度/Key） |
| P5 | 自动修复、审批 UI、崩溃恢复强化 | 部分实现/后续 |
| P6 | Windows 打包、安装、升级、签名 | 后续 |

## 2. 任务清单

### P0 环境与架构

| ID | 任务 | 依赖 | 验收 |
| --- | --- | --- | --- |
| ENV-01 | 盘点路径/工具链/Git/Codex/DeepSeek | - | 报告真实数据 |
| ENV-02 | 审计已有项目，避免覆盖 | ENV-01 | 只读检查记录 |
| ARC-01 | 架构文档 10 份 | ENV-01 | docs 齐全 |
| ARC-02 | 架构自检（并行/隔离/恢复/安全） | ARC-01 | 检查表 |

### P1 核心

| ID | 任务 | 依赖 | 验收 |
| --- | --- | --- | --- |
| CORE-01 | 类型与状态机 | ARC-02 | 单测：合法/非法转换 |
| CORE-02 | JSON Store + 事件日志 | CORE-01 | 原子写、重启读取 |
| CORE-03 | 安全路径/命令白名单 | CORE-01 | 路径穿越/危险命令拒绝 |
| CORE-04 | Git worktree Manager | CORE-03 | 创建/提交/删除 worktree |
| CORE-05 | Test Runner | CORE-03 | 真实退出码/日志 |
| CORE-06 | Scheduler 依赖/并发/重试/暂停 | CORE-01/02 | 并行时间重叠、依赖等待 |
| CORE-07 | Recovery | CORE-02/06 | Running→Ready、幂等 |
| CORE-08 | Provider 接口 + Scripted | CORE-04/05 | 文件真实写入 |
| CORE-09 | Codex Adapter | CORE-08 | 离线参数/错误测试 |
| CORE-10 | DeepSeek Adapter | CORE-08 | 离线 HTTP 测试 |

### P2 原型

| ID | 任务 | 依赖 | 验收 |
| --- | --- | --- | --- |
| PROTO-01 | Fixture 仓库 + 两个独立任务 | CORE-06/08 | 两 worktree |
| PROTO-02 | 并行执行 + 真实测试 | PROTO-01 | 时间重叠 + 2 个 test exit 0 |
| PROTO-03 | 合并 + 全量回归 | PROTO-02 | integration 测试通过 |
| PROTO-04 | 证据包 | PROTO-03 | runs/<id>/summary.json |

### P3 Dashboard

| ID | 任务 | 依赖 | 验收 |
| --- | --- | --- | --- |
| UI-01 | 本地 API + SSE | CORE-02 | 实时事件 |
| UI-02 | 任务板/Agent/日志/证据 | UI-01 | 实际状态，不造假 |
| UI-03 | Electron 壳 | UI-02 | 桌面可启动 |

### P4 真实 Provider（阻塞）

| ID | 任务 | 依赖 | 状态 |
| --- | --- | --- | --- |
| PROV-01 | Codex 真实调用 | PROV-02 | 阻塞：额度耗尽 |
| PROV-02 | Codex 健康/登录检查 | - | 已完成 |
| PROV-03 | DeepSeek Key 配置 | - | 阻塞：无 Key |
| PROV-04 | DeepSeek 真实调用 | PROV-03 | 未开始 |

## 3. 依赖图（简化）

```
ENV-01 → ENV-02 → ARC-01 → ARC-02
                         ↓
CORE-01 → CORE-02 → CORE-06 → CORE-07
   ↓         ↓         ↓
CORE-03 → CORE-04 → CORE-08 → PROTO-01 → PROTO-02 → PROTO-03 → PROTO-04
   ↓         ↓
CORE-05 ────┘
   ↓
UI-01 → UI-02 → UI-03

CORE-08 → PROV-01 (阻塞)
```

## 4. 本轮范围（必须交付）

- 10 份 docs；
- 核心模块可运行；
- 两个 Agent 并行、真实文件、真实测试、日志；
- 单元测试；
- Dashboard（最低可运行）；
- PROJECT_STATUS 真实结果与阻塞。

**不在本轮承诺：**
- 真实 DeepSeek/Codex 成功调用（已确认阻塞）；
- 完整自动修复策略的生产级质量；
- 安装包签名/自动更新；
- 真正的 OS 级沙箱（Docker 未启动）。

## 5. 风险

| 风险 | 概率 | 影响 | 缓解 |
| --- | --- | --- | --- |
| Codex 额度持续耗尽 | 高 | 无法真实联调 | 适配器离线测试 + 额度后重试 |
| 无 DeepSeek Key | 高 | 无法真实联调 | 用户配置 key；先用 scripted |
| Windows 沙箱不足 | 中 | 恶意代码影响本机 | 专用测试机/容器，路径+命令白名单 |
| Git worktree 路径/权限 | 中 | 并行失败 | ASCII 根目录、启动时自检 |
| 上下文超限 | 中 | 任务中断 | checkpoint + handoff |
| npm 官方源不通 | 中 | 依赖安装失败 | npmmirror |
| 测试夹具过于简单 | 高 | 只验证链路 | 后续引入真实项目回归 |

## 6. 下一步（本轮之后）

1. 配置 DeepSeek Key，跑两个真实模型任务；
2. Codex 额度恢复后跑 `demo:codex`；
3. 接入 SQLite 替换 JSON Store；
4. 完成审批 UI 与 Job Object 沙箱；
5. 用真实小型仓库做回归，不只用 fixture；
6. 打包为 Windows 安装包并签名。
