# Multi 3.0 使用与处理逻辑说明书

**版本：3.0.0-internal**  
**文档版本：1.0**  
**日期：2026-12-06**  
**适用：Windows 10/11 内测版（MSI / 桌面版）**

> 本文是内部测试说明书，不代替正式生产发布文档。当前安装包未签名，只用于内测。

---

## 1. 文档目的与阅读对象

本说明书面向三类读者：

| 读者 | 重点阅读 |
|---|---|
| BOSS / 项目负责人 | 第 4～14 章的操作流程、审批和验收 |
| 开发者 / 运维 | 第 15～18 章的处理逻辑、状态机、数据和故障处理 |
| 测试 / 验收人员 | 第 19 章限制、附录状态码和检查清单 |

本说明书中的“必须”“不得”是系统边界，不是建议。界面显示的真实数据优先于本文示例。

---

## 2. 安全声明与使用边界

### 2.1 本机模式

- 软件在本机运行，默认地址为 `http://127.0.0.1:7791`。
- 桌面版使用 Electron 独立窗口，不经过外部浏览器。
- 本机 `localhost` / `127.0.0.1` 访问自动获得本机 BOSS 身份，不需要配对。
- 局域网访问仍保留配对门禁，不能把本机模式当成局域网免认证。

### 2.2 密钥

- Provider API Key 只在保存时进入本机加密存储，页面只显示脱敏提示，不返回明文。
- 密钥不会写入安装包、源码包或日志。
- 不要把 `data/`、`settings.json`、日志或截图发给外部人员。

### 2.3 执行隔离

- 任务执行有文件声明、权限、工作区、Worker/VM 边界。
- 这些边界不能替代 Windows 低权限账户、AppContainer 或独立虚拟机。
- 不要在管理员账户下运行来源不明的项目脚本。

### 2.4 内测限制

```text
未签名
未做正式 MSI 代码签名
未做自动旧项目/旧 Agent 全量迁移
VM 实时画面需要抓屏辅助进程
```

---

## 3. 系统概览

### 3.1 组成

```text
Electron 桌面窗口
  └─ 本机 Node 服务（127.0.0.1:7791）
       ├─ Dashboard 页面（dashboard/）
       ├─ Multi3 API（/api/v3/*）
       ├─ SQLite 数据库（data/multi3.db）
       ├─ 设置与加密密钥（data/settings.json、data/keys/）
       ├─ 事件与审计（data/events.jsonl）
       ├─ 运行记录（data/runs/、workspaces/）
       └─ Worker / 执行节点 / Provider 调用
```

### 3.2 进程关系

1. 双击桌面快捷方式，启动 `wscript.exe`。
2. `launch-multi3.vbs` 启动 Electron。
3. Electron 主进程调用内置 `runtime/node.exe` 启动 `dist/src/cli.js serve`。
4. 服务监听 `127.0.0.1:7791`。
5. Electron 窗口加载 `/workbench.html`。
6. 关闭最后一个窗口时，Electron 会停止它启动的本机服务。

> 如果服务是外部先启动的，Electron 会复用现有服务；关闭窗口不会误杀外部服务。

### 3.3 端口与目录

| 项目 | 默认值 |
|---|---|
| 服务地址 | `http://127.0.0.1:7791` |
| 安装目录 | `%LOCALAPPDATA%\Programs\Multi 3.0` |
| 数据目录 | 安装目录下 `data\` |
| 数据库 | `data\multi3.db` |
| 设置 | `data\settings.json` |
| 事件 | `data\events.jsonl` |
| 日志 | `data\desktop-server.log`、`data\server.log` |
| 运行记录 | `data\runs\` |
| 工作区 | `data\workspaces\` |

---

## 4. 安装、启动、升级与卸载

### 4.1 MSI 安装

1. 双击 `Multi-3.0-Setup-3.0.0-internal.msi`。
2. 按向导完成安装。
3. 桌面出现 **Multi 3.0**，开始菜单出现同名快捷方式。
4. 双击快捷方式启动。

静默安装：

```powershell
msiexec /i Multi-3.0-Setup-3.0.0-internal.msi /qn /norestart
```

安装范围是当前用户，不需要管理员权限。安装路径：

```text
%LOCALAPPDATA%\Programs\Multi 3.0
```

### 4.2 绿色/便携版

解压桌面版压缩包后运行：

```text
start-multi3.cmd
```

或直接双击 `launch-multi3.vbs`。

### 4.3 首次启动

首次启动会：

```text
创建 data/
初始化 SQLite 表
加载默认 4 个 Agent、1 个团队
加载已迁移的 Provider 和公共技能
打开工作台
```

首次打开时没有项目，属于正常状态。

### 4.4 退出

- 关闭 Electron 窗口即退出前台。
- 由 Electron 启动的服务会一起停止。
- 如果窗口卡死，可在任务管理器结束 `electron.exe` 和对应 `node.exe`。

### 4.5 升级

1. 先退出 Multi 3.0。
2. 备份整个 `data/`。
3. 安装新版本 MSI。
4. 启动后检查 Provider、技能和项目。
5. 升级不会主动覆盖已有 `data/`。

### 4.6 回滚

```text
退出程序
恢复旧版安装包或旧目录
把备份的 data/ 放回原位置
启动旧版
```

回滚前必须确认旧版能读取当前数据库版本；跨大版本回滚要先备份，不要直接覆盖。

### 4.7 卸载

通过“设置 → 应用 → 已安装的应用”卸载。

卸载程序只删除安装文件，不主动删除 `data/`。需要彻底清理时手动删除安装目录下的 `data/`。

---

## 5. 页面导航与职责

顶部导航：

| 页面 | 地址 | 主要职责 |
|---|---|---|
| 工作台 | `/workbench.html` | 当前项目、进度、下一步、审批、预览 |
| 我的项目 | `/projects.html` | 创建、暂停、恢复、关闭项目 |
| AI 群聊 | `/chat.html` | 项目群聊、@成员、派发记录 |
| AI 团队 | `/team.html` | 默认成员、Provider/模型、角色 |
| 我的成果 | `/results.html` | 交付记录、文件、SHA-256、签收 |
| 设置 | `/settings3.html` | 预算、并发、超时、插件、Provider |
| 任务中心 | `/task-center.html` | Task/Run/Worker/节点/恢复 |
| 需求管理 | `/requirements.html` | 原始需求、版本、冻结、变更 |
| 考试中心 | `/exam-center.html` | 能力考试、BOSS 决策、团队覆盖 |
| 质量审查 | `/quality-center.html` | 质量队列、证据详情 |
| 上下文中心 | `/context-center.html` | 阈值、续接、检查点 |
| 成本与经验 | `/experience-center.html` | 成本、用量、经验 |
| 发布中心 | `/release-center.html` | 发布检查、版本 |
| 技能库 | `/skills.html` | 公共技能、继承、启停 |
| 节点画面 | `/vm-preview.html` | Hyper-V 实时画面（只读） |
| Provider | `/provider-center.html` | Provider/模型/连接测试 |
| 成品预览 | `/preview.html` | 项目成品文件浏览 |
| 帮助 | `/help.html` | 帮助文档 |

导航右侧的 `›` 用于横向滚动，不是隐藏功能。

![图 1：新版工作台（Electron 独立窗口）](D:/Multi3-takeover-706bd7d/ui-audit/new/workbench3.png)

---

## 6. 项目管理

### 6.1 创建项目

进入 **我的项目**：

1. 填写项目名称。
2. 填写项目目录，例如 `E:\projects\demo`。
3. 填写项目说明。
4. 点击“创建项目”。

处理逻辑：

```text
校验名称和目录不能为空
写入 projects / project_meta
初始化项目模式和成员关系
返回 projectId
```

项目目录建议先创建好。目录是任务读写文件的根路径，不要在项目运行中移动或重命名。

### 6.2 项目状态

| 状态 | 含义 | 可执行操作 |
|---|---|---|
| ACTIVE | 进行中 | 打开、暂停、关闭 |
| PAUSED | 已暂停 | 恢复、关闭 |
| CLOSED | 已关闭 | 只读；不再出现在活动项目 |

关闭项目不会删除磁盘文件。

### 6.3 项目模式

| 模式 | 用途 |
|---|---|
| new | 新项目 |
| continue | 继续已有项目 |
| analyze | 只分析 |
| modify | 修改已有项目，需要 BOSS 审批和允许路径 |

`modify` 必须提供审批 ID 和允许修改的路径。没有审批不能进入修改模式。

---

## 7. 需求管理

### 7.1 原始需求

1. 选择项目。
2. 在“原始需求”输入完整原文。
3. 点击“保存原始需求”。

原始文本永久保存，不用整理后的版本覆盖原文。

### 7.2 需求版本与冻结

需求详情分三个页签：

```text
版本
冻结
变更
```

冻结步骤：

1. 选择版本 ID。
2. 填写整理后的需求 JSON。
3. 填写 BOSS 审批 ID。
4. 提交冻结。

冻结后的版本状态为 `FROZEN`，并记录内容哈希。已冻结版本不能再直接修改，只能被新版本替代。

### 7.3 变更申请与审批

1. 填写变更原因。
2. 填写新版本 JSON。
3. 提交变更申请。
4. BOSS 输入审批 ID 并审批。

变更不覆盖旧版本。旧版本保留，新版本通过审批后生效。

### 7.4 状态

```text
DRAFT → FROZEN → SUPERSEDED
```

没有冻结的需求不能作为正式计划依据。

![图 2：需求管理双栏工作区](D:/Multi3-takeover-706bd7d/ui-audit/final/requirements.png)

---

## 8. 计划（Plan）与审批

### 8.1 生成计划

计划由项目目标、需求版本、团队和模型能力生成。计划必须绑定：

```text
项目
需求版本
任务列表
每个任务的负责人
依赖关系
验收标准
```

### 8.2 计划状态

```text
DRAFT → PROPOSED → APPROVED → ACTIVE → COMPLETED
                       ↘ REJECTED
ACTIVE → SUPERSEDED
```

规则：

- 只有 `PROPOSED` 可以审批。
- 只有 `APPROVED` 可以激活。
- 只有 `ACTIVE` 计划的任务可以运行。
- 计划被替代后，旧计划任务不能继续执行。

### 8.3 审批

在工作台“Plan 审批”中：

1. 选择 `PROPOSED` 计划。
2. 点击“审批”。
3. 输入 BOSS 审批 ID。
4. 审批后点击“激活”。

没有审批 ID 不能审批；审批是操作记录，不是界面装饰。

---

## 9. 任务、Run、审查与交付

### 9.1 任务状态机

```text
PENDING → READY → RUNNING → REVIEW → TESTING → COMPLETED
                    ↘ FAILED → READY / CANCELLED
                    ↘ BLOCKED → READY / CANCELLED
                    ↘ PAUSED → READY / CANCELLED
```

补充：

- `PENDING` 任务依赖未满足。
- `READY` 可以开始。
- `RUNNING` 正在执行。
- `REVIEW` 等待审查。
- `TESTING` 等待测试。
- `COMPLETED` 完成，不能再自动重开。
- `CANCELLED` 终止。

### 9.2 Run 状态

```text
QUEUED → RUNNING → COMPLETED
              ↘ FAILED
              ↘ PAUSED → RUNNING
              ↘ CANCELLED
```

### 9.3 审查状态

```text
PENDING → ASSIGNED → IN_PROGRESS → APPROVED
                              ↘ CHANGES_REQUESTED
                              ↘ FAILED / CANCELLED
```

审查只读，不允许审查者直接修改代码。审查不通过会产生返工请求，不会把失败显示成通过。

### 9.4 交付状态

```text
NOT_READY → VERIFYING → PASSED → DELIVERED
                    ↘ BLOCKED → VERIFYING
```

交付验证会检查：

```text
项目是否匹配
期望文件是否存在
必需文件是否为空
文件 SHA-256
交付记录
```

没有实际文件、文件为空或项目不匹配时，交付会被阻断。

---

## 10. 任务中心

### 10.1 指标

```text
总任务
待处理
执行中
阻塞
完成
```

这些数字来自真实任务状态，不按前端估算。

### 10.2 任务列表

可按以下状态筛选：

```text
全部 / 待处理 / 执行中 / 阻塞 / 审查中 / 完成 / 失败
```

点击任务查看当前状态和证据。

### 10.3 Run 执行记录

显示真实 Run：

```text
runId
taskId
agentId
状态
开始/结束时间
失败原因
```

### 10.4 执行节点

节点状态来自控制面：

```text
证书指纹
最近心跳
租约状态
Worker 能力
```

节点授权、撤销、崩溃计数重置需要 BOSS 权限。

### 10.5 派发 Run

输入 `runId` 后：

- “查询派发”检查当前派发状态和 Worker 任务。
- “取消派发”取消尚未完成的派发。

派发不是“创建假任务”，只对已存在的真实 Run 生效。

### 10.6 恢复

Worker 恢复评审需要 BOSS 处理。解决恢复项前，相关 Run 不应继续自动重试。

---

## 11. AI 团队、考试与权限

### 11.1 默认团队

新版默认：

```text
4 个默认 Agent
1 个默认团队
```

旧版的 375 个 Agent / 53 个团队没有整批导入，避免旧配置污染新版。

默认成员：

| 成员 | 角色 |
|---|---|
| 规划智能体 | planner |
| 开发智能体 | worker |
| 审查智能体 | reviewer |
| 集成智能体 | integrator |

### 11.2 成员绑定

每个成员绑定：

```text
Provider
Model
角色
权限
生命周期
考试状态
```

Provider 没有 Key 时，成员显示“待配置”，不能把未配置说成可用。

### 11.3 考试

考试状态：

```text
NOT_EXAMINED
PENDING
COMPLETED
FAILED
BLOCKED
```

考试只生成候选能力，不直接授予权限。

BOSS 决策：

```text
PENDING / APPROVED / REJECTED
```

能力访问：

```text
UNASSIGNED / ALLOWED / LIMITED / DENIED
```

只有 BOSS 批准的访问级别才能进入项目执行。

### 11.4 权限

常见权限：

```text
project.read
file.read
file.write
terminal
git
task.integrate
```

任务只能使用声明过的权限。越权写入会被拒绝。

---

## 12. 质量、上下文与成本

### 12.1 质量审查

质量队列来自真实任务状态：

```text
已完成
审查/测试中
阻塞
失败
```

点击任务查看证据。没有结构化证据时明确显示“无证据”，不生成假 PASS。

### 12.2 上下文续接

上下文阈值用于长任务：

```text
警告阈值
续接阈值
硬停止阈值
```

到达阈值后：

1. 生成检查点。
2. 保留已完成步骤和未完成步骤。
3. 新任务从检查点继续。
4. 不把旧上下文无限拼接到新请求。

### 12.3 成本与预算

成本来自 Provider 实际用量：

```text
输入 Token
输出 Token
缓存 Token
单价
实际费用
```

未知价格显示 `unknown`，不按 0 成本处理。

预算字段：

```text
全局预算
每日调用上限
每日成本上限
单任务成本上限
单任务调用上限
警告百分比
```

预算不足时任务应被阻断或暂停，不继续产生费用。

---

## 13. 成果、预览与发布

### 13.1 我的成果

按项目展示交付记录：

```text
交付 ID
计划版本
文件数
文件路径
文件大小
SHA-256
状态
```

`PASSED` 的交付可以 BOSS 签收，签收后状态变为 `DELIVERED`。

### 13.2 成品预览

浏览项目目录中的真实文件。没有成品时显示空状态，不展示演示文件。

### 13.3 发布中心

发布中心读取：

```text
健康状态
版本
发布记录
发布检查项
```

发布不是自动上线；它是交付前的检查入口。

---

## 14. Provider、技能、群聊与设置

### 14.1 Provider 中心

当前迁移了 7 个 Provider：

```text
DeepSeek
OpenAI / GPT
Qwen
Codex CLI
豆包
WorkBuddy CLI
Kimi
```

卡片显示真实品牌图标、Key 脱敏提示、模型数量、连接状态。

![图 3：Provider 中心（真实品牌图标）](D:/Multi3-takeover-706bd7d/ui-audit/final/provider-brand.png)

“测试连接”会发起真实调用，可能产生费用。

### 14.2 模型

每个模型包含：

```text
模型 ID
显示名
角色
上下文限制
启用状态
默认标记
价格/余额（未知显示 unknown）
```

### 14.3 技能库

公共技能默认继承给所有 Agent。技能只提供提示词和流程，不授予文件、终端或桌面权限。

启用/停用技能会立即影响后续 Agent 提示词，不追溯修改已完成任务。

### 14.4 AI 群聊

流程：

1. 选择项目。
2. 创建群聊。
3. 输入消息。
4. 勾选 @ 成员。
5. 发送并派发。

未 @ 的成员不会收到任务。派发记录绑定 `dispatch_id`，成员回复必须匹配请求的 Agent，不能静默换人。

当前聊天页的“模拟回复”用于验证派发归属，不等同于真实模型执行；真实执行以任务/Run 为准。

### 14.5 设置

设置项：

```text
全局预算 USD
最大并发
超时毫秒
重试次数
上下文阈值
自动暂停
项目预算 JSON
```

保存到本机 SQLite。非法 JSON 或越界值会被拒绝。

### 14.6 插件

插件中心支持：

```text
安装
考试
启用/停用
权限修改
运行记录
卸载
紧急撤销
```

紧急撤销会终止该插件的运行；不是普通停用。

---

## 15. 端到端标准流程

```text
1. 创建项目
2. 保存原始需求
3. 整理并冻结需求版本
4. 生成计划
5. BOSS 审批计划
6. 激活计划
7. 任务进入 READY / RUNNING
8. Worker 执行，写入声明的文件
9. 测试和审查
10. 不合格 → 返工；合格 → 交付验证
11. 验证通过 → PASSED
12. BOSS 签收 → DELIVERED
13. 在“我的成果”查看文件和 SHA-256
```

任何一步缺少证据，都不能跳到下一步。

---

## 16. 处理逻辑详解

### 16.1 请求身份

```text
本机 localhost → 自动 BOSS
带有效 token → 按 token 角色
无 token + 认证开启 → 401
角色不足 → 403 BOSS_REQUIRED
```

局域网访问必须配对，不能依赖本机自动 BOSS。

### 16.2 状态变更

所有关键对象经过统一状态机：

```text
Requirement
Plan
Task
Run
Review
Delivery
RuntimeRun
```

每次变更：

```text
校验当前状态
校验目标状态是否允许
校验版本号（可选）
写入 state_registry
写入历史哈希链
写审计事件
```

并发冲突返回 `STATE_VERSION_CONFLICT` 或 `STATE_CONFLICT`，不会静默覆盖。

### 16.3 工单/派发

Worker 派发要求：

```text
Run 必须是 RUNNING
Plan 必须是 ACTIVE
租约持有者匹配
fencing token 匹配
租约未过期
剩余租约大于任务超时
```

任一条件不满足返回 `WORKER_LEASE_INVALID` 或 `WORKER_RUN_NOT_RUNNING`。

### 16.4 文件边界

任务声明允许修改的文件。执行时：

```text
只允许写声明文件
越界路径拒绝
不允许用绝对路径绕过
项目根目录之外拒绝
```

这是应用层边界，不等同于操作系统沙箱。

### 16.5 证据门

完成步骤必须有证据：

```text
测试退出码
测试输出
审查结论
交付文件 SHA-256
```

完成但没有证据时，工作台会提示缺证据，不能把“完成”当成“验收通过”。

### 16.6 交付验证

验证顺序：

```text
项目匹配
期望文件非空
文件存在
文件大小/SHA
生成交付记录
```

验证失败返回 `BLOCKED` 和具体 issues，修正后可以重新验证。

### 16.7 密钥处理

```text
保存：DPAPI 加密后写入本机
读取：只在服务端解密，不下发前端
展示：只显示后 4 位提示
日志：不记录明文
```

### 16.8 审计

```text
events.jsonl 记录事件
state_registry_history 记录状态哈希链
审计锚点检测历史被改写
```

审计链断裂时，不应把记录当作可信验收证据。

---

## 17. 错误处理与常见问题

| 现象 | 原因 | 处理 |
|---|---|---|
| 页面 401 | 认证开启且无 token | 用本机地址或重新配对 |
| 403 BOSS_REQUIRED | 当前角色不是 BOSS | 用本机快捷方式/模式 |
| 创建项目 403 | 本机身份未生效 | 重启新版服务；确认不是旧进程 |
| 端口 7791 被占用 | 旧服务未退出 | 结束旧 `node.exe` 后重启 |
| 打开是旧页面 | 旧 Service Worker/旧进程 | 完全退出后重开；新版已清缓存 |
| Provider 显示未配置 | 未迁移 Key | 在设置/Provider 中心配置 |
| 交付 BLOCKED | 文件为空/缺失/项目不匹配 | 查看 issues 修正后重试 |
| 任务一直 READY | 依赖未满足/无可用成员 | 检查依赖、Provider、考试 |
| 模型调用失败 | Key/额度/网络/价格未知 | 测试连接，检查预算 |
| 节点画面黑 | 抓屏辅助未运行 | 启动 vm-preview 抓屏脚本 |
| MSI 安装被拒 | 旧版本/策略/文件占用 | 退出程序，检查安装日志 |

### 17.1 日志位置

```text
data/desktop-server.log
data/server.log
data/events.jsonl
```

### 17.2 诊断顺序

```text
1. 服务是否 200：/api/health
2. Provider 是否有 Key
3. 项目是否存在
4. 需求是否冻结
5. 计划是否 ACTIVE
6. 任务是否 READY/RUNNING
7. 是否有证据
8. 交付是否 PASSED
```

---

## 18. 备份、恢复与运维

### 18.1 备份

先退出程序，再复制整个 `data/`：

```powershell
Copy-Item "$env:LOCALAPPDATA\Programs\Multi 3.0\data" "D:\backup\multi3-data" -Recurse
```

不要只备份 `multi3.db`，设置、密钥、事件和运行记录也要一起备份。

### 18.2 恢复

```text
退出程序
保留当前 data 作为回滚点
把备份 data 放回
启动并检查 Provider/项目
```

### 18.3 重置

需要清空时：

```text
退出程序
重命名 data 为 data.old
重新启动
```

不要直接删除唯一一份 data。

### 18.4 端口修改

默认端口 7791。源码方式可用：

```powershell
node dist/src/cli.js serve --port 7792
```

桌面壳固定使用 7791；修改端口需要同步修改桌面壳。

---

## 19. 当前限制

```text
未签名、未做正式 MSI 签名
旧项目/任务/375 个 Agent/53 个团队未整批迁移
VM 实时画面依赖额外抓屏辅助
聊天页的模拟回复不等于真实模型执行
应用层文件边界不等于 OS 沙箱
Windows 专用
```

---

## 20. 术语

| 术语 | 含义 |
|---|---|
| BOSS | 本机最高权限操作者 |
| Plan | 计划版本，包含任务、依赖和负责人 |
| Task | 计划中的最小工作单元 |
| Run | 一次任务执行 |
| Review | 独立审查 |
| Delivery | 交付验证记录 |
| Evidence | 测试/审查/文件证据 |
| Provider | 模型服务商 |
| Agent | 绑定 Provider/Model/角色的执行成员 |
| Lease | Worker 对 Run 的租约 |
| Fencing token | 防止旧 Worker 覆盖新结果的令牌 |
| Checkpoint | 上下文续接检查点 |

---

## 21. 验收检查清单

```text
[ ] 服务 /api/health 返回 200
[ ] 桌面快捷方式启动 Electron 窗口
[ ] 7 个 Provider 可用，Key 脱敏
[ ] 创建项目成功
[ ] 保存原始需求成功
[ ] 冻结需求需要 BOSS 审批
[ ] 计划审批→激活成功
[ ] 任务能进入 READY/RUNNING
[ ] 失败不会显示成完成
[ ] 交付验证能阻断空文件
[ ] 成果页显示 SHA-256
[ ] 备份 data 后能恢复
[ ] 旧版 main 未被覆盖
```

---

## 附录 A：主要 API 分组

```text
/api/health                    健康检查
/api/v3/projects               项目
/api/v3/projects/:id/requirements
/api/v3/requirements/:id/versions
/api/v3/requirements/:id/freeze
/api/v3/requirements/:id/changes
/api/v3/plans/:id/approve
/api/v3/plans/:id/activate
/api/v3/projects/:id/workbench
/api/v3/projects/:id/team
/api/v3/projects/:id/plans
/api/v3/projects/:id/results
/api/v3/deliveries/:id/accept
/api/v3/tasks/:id/claim
/api/v3/reviews/:id/submit
/api/v3/execution-nodes
/api/v3/worker-jobs/*
/api/exams
/api/exams/decision
/api/settings
/api/settings/providers
/api/usage
```

## 附录 B：关键状态码

```text
BOSS_REQUIRED
PROJECT_NOT_FOUND
STATE_CONFLICT
STATE_VERSION_CONFLICT
ILLEGAL_STATE_TRANSITION
STATE_UNCHANGED
WORKER_RUN_NOT_RUNNING
WORKER_LEASE_INVALID
WORKER_LEASE_TOO_SHORT
DELIVERY_PROJECT_MISMATCH
EMPTY_EXPECTED_ARTIFACTS
DISPATCH_BINDING_INVALID
```

## 附录 C：快捷操作

```text
关闭窗口：退出前台并停止由桌面壳启动的服务
刷新页面：重新读取当前页面数据
导航 ›：横向滚动更多功能
```

---

**文档结束**
