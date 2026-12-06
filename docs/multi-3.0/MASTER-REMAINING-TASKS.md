# Multi 3.0 剩余项总任务包

主任务：`M3-REMAINING-ALL`  
分支：`fix/multi3-system-takeover`  
基线：`22378c2`（发布门 107/107）  
机器可读清单：`docs/multi-3.0/MASTER-REMAINING-TASKS.json`

## 规则

```text
所有剩余项作为一个任务包集中处理
不删除测试
不放宽断言
不恢复宿主任意执行
不用 Scripted/伪证据冒充真实 AI/Windows 隔离
每项必须有代码、测试、脱敏证据
外部阻塞项必须明确标记，不伪造通过
```

## 子任务状态

| ID | 项目 | 状态 | 依赖 |
|---|---|---|---|
| M3-06A | 控制器 Job API/UI | CLOSED | — |
| M3-06B | 构建/测试/运行/EXE 模板 | CLOSED | 06A/07A |
| M3-06C | 大型构建/EXE 产物分块回传 | PARTIAL | 06B |
| M3-07A | 节点实时进度/运行中取消 | CLOSED | — |
| M3-07B | 软件运行预览/构建产物 | TODO | 07A/06B |
| M3-07C | 节点断线/崩溃恢复/环境重置 | PARTIAL | 07A |
| M3-09 | 受控工具行为证明/CI 防绕过 | PARTIAL | — |
| M3-10 | 真实 AI 开发闭环 | BLOCKED_PARTIAL | 06B/07B |
| M3-11 | 现有软件二次开发 E2E | TODO | 06B/10 |
| M3-12 | 多项目并行/OS 级隔离 | TODO | 07C |
| M3-13 | 完整崩溃恢复 | PARTIAL | 07C |
| M3-14 | 大脑跨模型稳定性/三关口 | PARTIAL | — |
| M3-15 | 岗位 UI/考试失败矩阵 | PARTIAL | — |
| M3-16 | 无任务上下文群聊接管防护 | PARTIAL | — |
| M3-17 | 进度与验收证据强绑定 | PARTIAL | — |
| M3-18 | 软件运行界面/构建产物预览 | PARTIAL | 07B |
| M3-APPLE-UI | Apple Design 页面优化 | TODO | 06A/07B/17/18 |

## 数量

```text
子任务：17
TODO：6
PARTIAL：9
BLOCKED_PARTIAL：1（真实付费 AI 外部条件）
完全关闭：0
```

## 外部阻塞

```text
真实付费 AI：需 BOSS 授权/额度
签名 MSI：需证书/发布批准
正式 2.2.85 迁移：需隔离副本授权
OS 级隔离证明：需独立 VM/节点
BOSS 最终审批
```

## 处理约定

1. 先关闭依赖链最短的本地项：09 → 06A → 07A → 06B → 07B → 18 → 11。
2. 13/12 与 07C 同步做恢复和隔离测试。
3. 14/15/16/17 与主链并行，用程序化测试证明，不靠提示词。
4. 10 在授权和隔离环境就绪后做；未就绪保持 BLOCKED，不伪造。
5. 所有功能项完成后再做 M3-APPLE-UI，统一用 Apple Design 优化页面。
