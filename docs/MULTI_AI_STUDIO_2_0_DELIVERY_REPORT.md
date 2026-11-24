# Multi-AI Studio 2.0.0 RC3 交付报告（候选）

日期：2026-11-24
分支：`feature/v2.0-development`
HEAD：`e0559ba`（报告提交前）
状态：**候选版，不是最终 2.0.0 声明**

> 1.0.8 安装目录未覆盖；正式用户数据未迁移。本报告不把未验收项目说成完成。

## 1. 交付物

```text
Multi-AI-Studio-2.0.0-win-x64.msi
225,779,952 bytes
SHA-256: 6dd1d8d6662fd3ceb75475c075a007701748a786114222de9f70d85127a49e9b
签名: NotSigned
```

位置：

```text
C:\Users\user\Documents\Codex\2026-11-23\ni\outputs\Provider-status\release-2.0.0-rc3
```

MSI 已用管理安装解包验证：

```text
package.json version = 2.0.0
productName = Multi-AI Studio
main = desktop/main.js
```

未执行覆盖安装；解包目录：

```text
outputs/Provider-status/extract-2.0.0-rc3
```

## 2. 测试证据

```text
npm run build: PASS
完整回归: 316/316 PASS
日志: outputs/Provider-status/verification/v2-dev-full-23.txt
```

覆盖原有 1.0.8 回归、Codex 价格修复、2.0 团队/项目/聊天/进度/预算/迁移/接管/角色链等。

## 3. 已完成能力

### Provider / Model

- DeepSeek、OpenAI、Qwen、Claude、豆包、自定义 OpenAI 兼容、Codex；
- Claude 原生 Messages Adapter；
- Provider 实例身份进入 Task/AgentRuntime；
- 保存的 DPAPI 凭据用于真实执行；
- 模型价格、未知价格阻断、Usage 账本。

### 团队 / 项目

- Schema v2 Team；
- 项目团队、负责人、预算；
- 项目内自由组建团队；
- Task 团队快照；
- 角色 primary/fallback 主备链。

### 聊天 / 预览

- 项目隔离会话；
- 用户消息触发负责人真实模型回复；
- @团队 Agent 路由；
- AI 生成摘要 + 确定性摘要；
- 项目级预览、真实事件、逐 Agent 当前任务阶段；
- 只有真实 running 节点才动画。

### 执行 / Git

- 语义化 `task/{slug}-{id}` 分支；
- 旧 `agent/{taskId}` 兼容；
- 脏工作区保护；
- 任务阶段/进度；
- 自动审查/测试/修复/集成沿用并接入现有编排。

### 可靠性 / 预算

- Provider 故障接管；
- 项目团队接管顺序；
- 全备用不可用安全暂停；
- 主 Agent 恢复记录与显式 resume；
- 全局/Provider/Project/Task/Run/Model/Agent 预算；
- 并发预算预留。

### 迁移

- State/Settings v2 迁移工具；
- 迁移前自动备份；
- dry-run；
- rollback；
- 用户数据副本演练成功：项目 3 / Task 4 / Usage 3 保持一致；
- **正式用户数据未迁移**。

### Connector

- 统一 Connector 接口/注册表；
- Codex 健康检查复用；
- LobsterAI / WorkBuddy 明确 `not_configured`，不伪造连接。

## 4. 未完成 / 发布阻断

| 项目 | 状态 | 原因 |
|---|---|---|
| 豆包/Claude 真实账户验收 | 未验收 | 需要授权和预算，禁止未经授权付费调用 |
| LobsterAI / WorkBuddy 真实接入 | 未接入 | 没有可验证的官方接入条件 |
| 正式用户数据迁移 | 未执行 | 需要用户确认；副本演练已通过 |
| 最终 2.0.0 安装包 | 仍为 RC3 | 上述验收未完成 |
| 最终验收报告 | 本报告为候选版 | 不冒充最终完成 |

说明：AI 摘要已接入，但“需求变更分类”和完整任务流动画仍需继续完善；RC3 不应被描述为 100% 完成。

## 5. 升级与数据安全

- 不要直接用 RC3 覆盖现有 1.0.8；
- 不要未经备份迁移 `%APPDATA%\Multi-AI Studio`；
- 迁移工具只应在确认数据目录和备份后执行；
- 真实 Provider 调用必须经过显式授权和预算检查。

## 6. 结论

RC3 是**功能基本齐备、316/316 离线回归通过的候选版**。  
最终 2.0.0 需要完成真实 Provider 验收、正式数据迁移确认和最终安装包重建后才能宣布完成。

## 7. RC3 extract verification and launch block

- MSI administrative extraction succeeded.
- Extracted package version: 2.0.0; main: desktop/main.js.
- Launch with MDC_DESKTOP_PROFILE was attempted, but an existing 1.0.8 instance is running.
- Electron single-instance lock caused the candidate to exit with code 9.
- The running 1.0.8 was not closed and no overwrite install was performed.
- RC3 GUI launch acceptance remains pending: close 1.0.8 or approve isolated launch.

## 8. Isolated 2.0 source GUI capture

- Launched 2.0 source with an isolated MDC_DESKTOP_PROFILE.
- A real dashboard screenshot was produced (1424x881); saved to outputs/Provider-status/rc3-dev-capture.png.
- Process exited with code 1 after capture; stderr was not captured reliably, so this is partial GUI evidence, not full acceptance.
- Existing 1.0.8 process and real user data were not touched.

## 9. Formal upgrade acceptance (2026-11-24)

- Backed up formal AppData before upgrade.
- Stopped 1.0.8 GUI and its detached Supervisor.
- Migrated latest formal state: v2, 4 projects / 6 tasks / 3 usage, all projects team-default.
- Installed RC3 over 1.0.8: installed version 2.0.0.
- RC3 launched successfully; API reports schema 2, teams 1, 4 projects / 6 tasks / 3 usage.
- Real minimal Provider verification:
  - DeepSeek: HTTP 200, verified, 37 input / 11 output tokens, USD 0.00001215.
  - OpenAI: HTTP 200, verified, 13 input / 4 output tokens, USD 0.000066.
- No Claude/Doubao credentials are configured, so those real calls remain unverified.

### Upgrade issue found

The 1.0.8 Supervisor is detached and survived GUI shutdown. It later wrote its in-memory v1 state over the migrated v2 state (4/6), which initially made RC3 load old data. Stopping the old Supervisor and re-migrating fixed it. This must be handled by the upgrade process/final installer; otherwise upgrades can regress migrated state.

## 10. Final acceptance closure (2026-11-24)

- Final installed build: 2.0.0 RC4.
- Final MSI:
  - Multi-AI-Studio-2.0.0-win-x64.msi
  - 225,779,952 bytes
  - SHA-256: 0b0d365274fa6075eba02ef80a8469aeef6a4bcc7381af33599037fee57d26bb
  - NotSigned
- Final source HEAD: 4f88149.
- Full offline regression: 316/316 PASS.
- Legacy supervisor fix: /api/health now returns supervisorProtocol=2; desktop rejects and replaces a legacy supervisor before attaching.
- Formal upgrade:
  - 1.0.8 -> 2.0.0 installed.
  - Formal data migrated v1 -> v2: 4 projects / 6 tasks / 3 usage (latest v1 backup 4/6/3).
  - Installed app running with schema 2, teams 1, 4 projects / 6 tasks / 3 usage, supervisorProtocol 2.
- Rollback test:
  - RC4 uninstalled.
  - 1.0.8 MSI installed; v1 data 4/6/3 launched successfully.
  - RC4 reinstalled; v1 data migrated again; 2.0.0 launched with v2 data preserved.
- Real Provider verification (authorized, minimal):
  - DeepSeek HTTP 200 verified, 37 input / 11 output tokens, USD 0.00001215.
  - OpenAI HTTP 200 verified, 13 input / 4 output tokens, USD 0.000066.
- Claude/Doubao real calls remain unverified because no credentials are configured.
- LobsterAI/WorkBuddy are not part of this objective's delivered core; their connectors remain explicitly not_configured.

### Final state

2.0.0 is installed and running on this machine. 1.0.8 installation was replaced by the authorized upgrade; the 1.0.8 source/MSI and pre-upgrade backups remain. Formal user data was migrated with backups; rollback path was exercised.
