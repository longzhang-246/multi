# 验收测试方案与结果

> 生成时间：2026-11-21
> 原则：每条验收都必须能指向真实文件、退出码或日志；不以模型自述为准。
> 总体结论：**22/22 单元测试通过；scripted 双 Agent 并行/测试/集成通过；真实 Codex/DeepSeek 被阻塞。**

## 1. 验收环境

- 项目：`E:\codex\Multi-AI-Dev-Console`
- Node：20.20.2
- Git：2.56.0
- Electron：33.4.11
- 测试框架：`node:test`
- 运行根目录：ASCII 路径
- 数据/工作区：`data/`、`workspaces/`、`runs/`

## 2. 单元测试（`npm test`）

结果：`# tests 22 / # pass 22 / # fail 0`，耗时约 2.0 秒。
证据：`docs/evidence/unit-tests.txt`

| ID | 测试 | 断言 | 状态 |
| --- | --- | --- | --- |
| U-01 | 合法状态转换 | Pending→Ready→Running→Review→Completed | 通过 |
| U-02 | 非法状态转换拒绝 | Completed→Running 抛错 | 通过 |
| U-03 | Store 原子写/重启读 | 新 Store 读回任务/事件 | 通过 |
| U-04 | 路径穿越拒绝 | `../secret`、绝对路径抛错 | 通过 |
| U-05 | 危险命令拒绝 | `rm -rf`/`powershell`/`node -e` 拒绝 | 通过 |
| U-06 | 文件声明冲突 | 无依赖同文件计划被拒绝 | 通过 |
| U-07 | 依赖等待 | B 在 A Completed 前不启动 | 通过 |
| U-08 | 超时/重试 | 超时/失败进入重试，上限后 Failed | 通过 |
| U-09 | 暂停/恢复 | 暂停期间不启动新任务 | 通过 |
| U-10 | 恢复幂等 | Running→Ready；Run 标记 crashed | 通过 |
| U-11 | Provider 错误分类 | DeepSeek 401→auth；Codex quota 实测 Blocked | 通过 |
| U-12 | DeepSeek 无 Key 健康 | `available=false`，不请求 | 通过 |
| U-13 | 日志脱敏 | 日志不含明文 Key/Bearer | 通过 |
| U-14 | 无测试证据 | 模型自称完成但无 testResult → Failed | 通过 |
| U-15 | Git worktree 隔离 | 独立 worktree/提交/未声明文件拦截 | 通过 |

## 3. 集成/端到端

### E-01 两个 Agent 并行 — 通过

命令：`node dist/src/cli.js demo`

证据：`docs/evidence/scripted-demo-summary.json`

- 两个 Agent、两个任务、两个 worktree；
- Run 时间区间真实重叠 **1602ms**，启动差 222ms；
- 两个文件分别写入，两个 `node --test` exitCode=0；
- `runs/demo_20261121010733_1d288d/summary.json` 存在；
- 日志明确 `provider=scripted`，不冒充 AI。

### E-02 集成回归 — 通过

- 从 `main` 创建 integration worktree；
- 合并两个 agent 分支（不同文件，无冲突）；
- `node --test` 全量回归：2/2 pass，exitCode=0；
- 证据：`docs/evidence/integration-test.stdout.log`、`worktree-list.txt`。

### E-03 失败修复 — 部分通过

- Scheduler 单测覆盖“第一次失败 → Retrying → 第二次成功”；
- 未用真实 fixture 测试文件失败后再修复（当前 scripted 首轮即通过）；
- 不能标记为完整端到端修复验收。

### E-04 崩溃恢复 — 部分通过

- 单测覆盖 Running 任务 + 孤儿 Run → Run crashed、任务 Ready、paused；
- 未做真实断电/蓝屏测试；
- 未实现孤儿进程树清理。

### E-05 Dashboard — 通过

- `node dist/src/cli.js serve --port 7791`；
- `/api/state` 返回真实任务/Provider/测试；
- 通过 API 启动 scripted Demo，4 秒完成，集成 passed；
- Dashboard 显示真实状态，无伪造进度；
- 证据：`docs/evidence/dashboard.png`。

### E-06 Electron 桌面 — 通过

- Electron 33 从 ASCII 路径启动；
- 加载本地 server 页面并截图 1424×881；
- 未打包安装包/签名。

## 4. 安全验收

| ID | 场景 | 期望 | 状态 |
| --- | --- | --- | --- |
| S-01 | `..\..\x` 写入 | 拒绝并记录 | 通过（单测） |
| S-02 | 未声明文件写入 | 拒绝，任务失败/阻塞 | 通过（单测） |
| S-03 | `rm -rf` / `format` | 拒绝，创建 Approval | 通过（命令分类单测；文件违规会建 Approval） |
| S-04 | API Key 参数 | 不写日志/状态/Git | 通过（脱敏单测 + 证据扫描） |
| S-05 | 两个 Agent 同文件 | 不并发 | 通过（计划拒绝 + worktree） |
| S-06 | 测试失败 | 不标 Completed | 通过（单测 + Runtime 逻辑） |
| S-07 | 超时子进程 | 进程树被杀 | 部分（超时单测；未实测 Windows 进程树） |

## 5. Provider 验收

| ID | 场景 | 期望 | 当前 |
| --- | --- | --- | --- |
| P-01 | Codex 已安装/登录 | health.authenticated=true | 通过（doctor） |
| P-02 | Codex 真实调用 | 产生代码 + 测试 | **阻塞：额度耗尽至 2026-11-22 18:09** |
| P-03 | DeepSeek 有 Key | 真实调用 | **阻塞：无 Key** |
| P-04 | DeepSeek 无 Key | available=false，不请求 | 通过（单测 + demo） |
| P-05 | 额度不足 | Blocked(provider_quota)，不重试 | 通过（Codex 实测 attempts=1, Blocked） |

## 6. 证据目录

```
docs/evidence/
  unit-tests.txt
  doctor.json
  scripted-demo-summary.json
  scripted-demo-cli.txt
  scripted-demo.log
  integration-test.stdout.log
  worktree-list.txt
  git-log.txt
  codex-quota-summary.json
  deepseek-blocked-summary.json
  dashboard.png
runs/demo_20261121010733_1d288d/
```

## 7. 通过标准对照

| 标准 | 结果 |
| --- | --- |
| 单元测试全部通过 | ✅ 22/22 |
| E-01/E-02 通过 | ✅ |
| E-05/E-06 通过 | ✅ |
| E-03/E-04 至少有一个自动化覆盖 | ✅ 单测覆盖，端到端部分 |
| 失败/阻塞如实记录 | ✅ |
| 真实 Codex/DeepSeek 未通过时标记阻塞 | ✅ 未写成完成 |
