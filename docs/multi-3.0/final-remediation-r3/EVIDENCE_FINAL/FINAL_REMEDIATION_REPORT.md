# Multi 3.0 GPT 独立审查整改最终报告

- 执行人：DeepSeek
- 验收人：GPT（独立复审）
- 分支：feature/multi-3.0
- 代码 HEAD：e957158
- 基线：a586053 / 0f29354
- 日期：2026-12-03

## 第一部分：问题整改总表

| 编号 | 原始问题 | 修改文件 | 修改内容 | Commit | 反向测试 | 结果 | 证据 | 状态 |
|---|---|---|---|---|---|---|---|---|
| P0-01 | stdout V8 测试事件可伪造 | `plugin-test-events.ts`、`plugin-tests.ts`、`plugin-test-preload.ts` | stdout 降级为不可信日志；随机 HMAC key 由 preload 读取后删除；退出时写签名断言收据；PASS 必须有验签收据、测试数/断言数、exitCode | 35d1086 | `plugin-test-trust.test.ts`：伪造 V8/TAP/JSON、无断言、无测试、早退、缺收据、SIGKILL、超时、撤销 | 真实 PASS/失败 FAIL；伪造均非 PASS | `TEST_LOGS/p001-*`、`p101-*` | TESTED |
| P0-02 | 考试 HMAC key 在 SQLite | `governance.ts`、`plugin-exams.ts`、`agent-plugin-exams.ts`、`secret-store.ts`、`exam-definition.ts`、`exam.ts` | 密钥移到 `keys/` DPAPI 文件，旧 `m3_meta` 密钥迁移后删除；`record(number)` 运行期拒绝；按答案计分；凭证绑定 agent/provider/model/plugin/hash/permissions/rules | 8b79e0b | `exam-credentials.test.ts`、`plugin-exams.test.ts`、`agent-plugin-exams.test.ts`：改分、复制库、改签名、模型/插件变化、密钥在 DB 外 | 篡改/复制库/数字分数均拒绝 | `TEST_LOGS/p002-*` | TESTED（DPAPI CurrentUser） |
| P0-03 | AuditLog 未接签名锚点 | `anchor.ts`、`audit.ts`、`bootstrap.ts`、`secret-store.ts` | 每条事件写 Ed25519 签名锚链；启动/自检校验链、count、锚点签名；旧无签名锚 fail-closed | 7d20f7e、395c80d、3a6fbb9 | `audit-anchor.test.ts`：改事件、删事件、改 prev/event hash、改锚点、截断、双篡改、旧锚、启动拒绝 | 9 类均检测；启动抛 AUDIT_INTEGRITY | `TEST_LOGS/p003-*` | TESTED |
| P1-01 | Windows 沙箱源码缺失；TIMEOUT 冒充拒绝 | `tests/multi3/test-plugin.test.ts`；`native/plugin-sandbox/Launcher.cs` 存在于源码 | 源码归档加入 `native`；子进程探针改 `spawnSync` 并要求 EPERM/EACCES；网络 ETIMEDOUT 不判 PASS | 555991c | 文件/子进程明确 PASS；网络 TIMEOUT/FAIL 标 UNPROVEN | 文件/子进程 TESTED；网络 UNPROVEN | 沙箱日志 | PARTIAL + 外部 BLOCKED |
| P1-02 | 现有项目写入门禁未接入；approvalId 未验签 | `project-modes.ts`、`approvals.ts`、`plugin-gate.ts`、`projects.ts`、`api.ts` | 默认 analyze 只读；modify 必须 Ed25519 审批；每次写入重验签/基线/realpath/范围；新项目写 new；插件文件/Git 写走门禁 | 45c5a8c、2dd154f | `project-modes.test.ts`、`project-gate.test.ts`：伪造/过期/重放/范围外/漂移/回滚；现有项目读可写拒 | 插件入口与审批 TESTED；Worktree/所有写入口未覆盖 | `TEST_LOGS/p102*` | PARTIAL |
| P1-03 | 审查未绑定 COMPLETED Run | `tasks.ts`、`db.ts` | reviewer_assignments 增 task_run_id；assign 只取 COMPLETED；submit 必须匹配绑定 Run 与 Plan | 45c5a8c、2dd154f | `review-run-binding.test.ts`：RUNNING/FAILED/旧 Run/自审拒绝，最新 COMPLETED 通过 | TESTED | `TEST_LOGS/p103*` | TESTED |
| P1-04 | Auto Runner 固定 cwd、exit0 即完成 | `auto-runner.ts` | 按任务 project 取根目录；项目模式校验；前后文件哈希；必须文件变化；verify 命令；证据含真实 SHA；等待 taskkill | eb1a741 | `auto-runner.test.ts`：成功、exit3、exit0 无变化 FAIL、文件证据 | TESTED（无 Git Worktree） | `TEST_LOGS/p104-*` | PARTIAL |
| P1-05 | WAL copy 不安全；Review 映射错 | `migrate.ts`、`schema.ts` | `VACUUM INTO` + integrity_check；Review 按 runId 或 task+developer+时间匹配 COMPLETED Run；缺开发者不伪造；legacy_reviews 全保留 | c4f22a6 | `migrate.test.ts`：WAL committed 数据进 backup、81 legacy reviews、34 可证明、无假 independent | TESTED（fixture） | `TEST_LOGS/p105-*` | TESTED；正式副本 BLOCKED |
| P1-06 | 插件 enable/disable/runs 路由缺失；E2E 被后续动作掩盖 | `plugin-routes.ts`、`plugin-routes.test.ts`、`ui-click-e2e.js` | 补 GET runs、POST enable/disable；单测每步读 DB；E2E 每步新开 DB 核对 | 797be5c | `plugin-routes.test.ts`；E2E 安装/考试/停用/启用/再停用/撤销/权限/卸载 | TESTED | `TEST_LOGS/p106-*`、UI JSON | TESTED |
| P1-07 | 签收前未重扫文件 | `delivery.ts`、`delivery-flow.test.ts`、`delivery-accept.test.ts` | accept 前重新 scan expected、realpath、size、SHA；对比 actual；变化阻止 | 01f7ce8、d16a1d9 | modify/delete/same-length replace/未变正常 | TESTED | `TEST_LOGS/p107*` | TESTED |
| P1-08 | MCP 权限由调用方声明；无 SSRF | `mcp.ts`、`mcp.test.ts` | 权限从 agent profile + server permissions 核验；拒绝 localhost/私网/链路本地/元数据；DNS 复核；redirect:error | 01f7ce8 | `mcp.test.ts`：无身份/无权限拒绝；127/::1/10/169.254/localhost 拒绝；DNS 私网；302 不跟随 | SSRF/权限 TESTED；未接产品调度，保持禁用 | `TEST_LOGS/p108-*` | PARTIAL |
| P2-01 | Budget key 未绑定项目/金额 | `budget.ts`、`budget.test.ts` | 同 key 不同项目/金额拒绝 | 2667970 | 预算测试 | TESTED | `TEST_LOGS/p2-*` | TESTED |
| P2-02 | plugin_usage 未写 | `plugin-gate.ts`、`plugins.test.ts` | 成功执行写 plugin_usage cost | 2667970 | 付费插件结算测试 | TESTED | `TEST_LOGS/p2-*` | TESTED |
| P2-03 | 撤销计数不准 | `plugins.ts`、`plugin-routes.test.ts` | 统计 disable 前后活跃 Run | a8b8c4a | 撤销 1 个 AUTHORIZED Run | TESTED | `TEST_LOGS/p2b-*` | TESTED |
| P2-04 | owner_pid 非插件 Worker | `plugin-gate.ts`、`plugin-tests.ts` | test-runner 启动后回填 sandbox 进程 PID 到 plugin_grants | 5cf6023 | `plugin-test-trust.test.ts`、`test-plugin.test.ts`：worker pid>0 且 != 主进程 | TESTED | `TEST_LOGS/workerpid-*` | TESTED |
| P2-05 | 项目审批未验签 | `project-modes.ts` | 已并入 P1-02 | 45c5a8c | 伪造/过期/重放 | TESTED | `TEST_LOGS/p102*` | TESTED |
| P2-06 | MCP 无 SSRF | `mcp.ts` | 已并入 P1-08 | 01f7ce8 | 私网/loopback/DNS/redirect | TESTED | `TEST_LOGS/p108-*` | TESTED |

## 第二部分：安全攻击测试实际结果

- 伪造 V8 帧/TAP/JSON：`noassert/fakev8/early/fakereceipt/killed` 均非 PASS。
- 无断言测试：UNKNOWN。
- 测试被 SIGKILL：UNKNOWN。
- 超时：TIMEOUT，不记 PASS。
- 撤销：UNKNOWN。
- 考试 DB 改分、复制数据库、改签名：CREDENTIAL_SIGNATURE_INVALID。
- 数字分数直接 record：EXAM_RESULT_UNTRUSTED。
- 审计 9 类篡改：EVENT_HASH/PREV_HASH/ANCHOR_SIGNATURE/ANCHOR_LEGACY/启动 AUDIT_INTEGRITY。
- 项目伪造/过期/重放/范围外/漂移：拒绝。
- 交付 modify/delete/replace：DELIVERY_REVERIFY_FAILED/MISMATCH。
- MCP：localhost/127/::1/10/169.254 拒绝；302 不跟随。

## 第三部分：完整回归

```text
Node：v20.20.2
npm：10.8.2
Multi3：78/78 PASS
完整 npm test：413/413 PASS
六页点击 E2E：28 项断言 PASS
```

E2E 注意：Edge target 在输出 `ok=true` 后偶尔不退出，需要终止进程；断言全部通过。

关键日志：

```text
docs/multi-3.0/gpt-remediation-batch3/TEST_LOGS/
  final-remediation-full.log
  p001-* / p002-* / p003-*
  p101-* / p102* / p103* / p104-*
  p105-* / p106-* / p107108* / p2-* / p2b-*
  remediation-e2e3.log
```

## 第四部分：未完成事项

### BLOCKED（外部）

- 真实 AI 联考 / A-B-C 项目：无付费 Provider 凭据与额度。
- Windows 正式安装/升级/回滚：无隔离 VM。
- 网络沙箱拒绝证明：当前仅 ETIMEDOUT，未得到明确 EPERM；需隔离 VM/内核审计。
- MSI 签名/发布：无证书与 BOSS 发布批准。
- 正式 2.2.85 数据迁移：无隔离副本，正式库禁止修改。
- GPT 独立复审/BOSS 最终验收。

### PARTIAL（本地）

- P1-01 网络边界 UNPROVEN；文件/子进程明确拒绝。
- P1-02 插件文件/Git 写门禁已接，Git Worktree 与所有非插件写入口未全覆盖。
- P1-04 无 Git Worktree 隔离；test-runner owner_pid 已回填（5cf6023），R9 restart stale-close 竞态已修复（66c3955）。
- P1-08 MCP 安全边界已加固，但未接入产品调度，保持禁用。

### NOT_STARTED

- 真实 Provider 密码学身份。
- Windows VM 内完整安装验收。

## 第五部分：发布判断

```text
本地可修复项：已完成或明确 PARTIAL
产品整体：未完成
外部验收：BLOCKED
正式发布：禁止
```

本报告不宣布 Multi 3.0 正式完成，也不授权合并 main 或发布 MSI。

## 最终补充（66c3955）

- 新增 Worker restart generation/child 守卫，修复 R9 旧进程 close 覆盖新 Worker 的竞态；R9 连续 3 次通过。
- test-runner owner_pid 回填为 sandbox 进程，P2-04 由 PARTIAL 改为 TESTED。
- 最终回归：Multi3 78/78，npm test 413/413，六页 E2E 28/28。

## 二次整改补充（代码 c9a660c）

- P0-01：测试收据新增 completed，父子进程要求 completed===registered；注册后退出、断言后中断、伪造计数、注册不结束均不产生 PASS。
- P0-02：真实 provider 缺 task_run_credentials 抛 RUN_IDENTITY_REQUIRED；仅 Scripted 机制测试豁免；pricing 夹具补真实考试凭证。
- P1-02：新增 currentHash 受控基线，合法写 10 文件可连续成功；外部修改仍漂移；现有项目禁止 PATCH 成 new；file modify、git branch-create 纳入写门禁。
- P1-04：Auto Runner 每任务独立 Git Worktree，原项目不变；失败/超时清理；无 Git 的 existing 项目拒绝执行；成功后保留 worktree，不自动合并。
- P1-08：DNS 解析后固定 IP，禁止 redirect，未声明权限工具拒绝；MCP 继续禁用。
- R9：旧进程 close 回调 generation/child 守卫，连续 3 次通过。
- 最终回归：Multi3 78/78，npm test 413/413，E2E 28/28。

## 第三轮补充（代码 e957158）

- P0-01：记录 registered/started/completed/treeClosed；包装 t.test 嵌套上下文；父测试结束时子测试未完成 → treeClosed=0，父进程拒绝 PASS。正常嵌套 PASS，孤立嵌套 UNKNOWN，嵌套挂起 TIMEOUT。
- P0-02：缺 Provider/Model/Version、unspecified、凭证 unspecified 全部拒绝；ProviderAgentRuntime 必须显式 model/version，不再使用 provider-default；Scripted 仅机制测试。
- P1-02：modify 模式强制 Git Worktree；插件 File/Git/Test 执行根切到 worktree；原项目不变；无 Git existing 拒绝。旧 2.x 入口仍未接入，明确列在 WRITE_ENTRY_AUDIT.md。
- P1-04：Auto Runner 等 close 才完成；超时/取消 taskkill /T；超时/取消/并行/用户 WIP 测试通过；父进程 SIGKILL 进程树仍 UNPROVEN。
- P1-08：IPv4-mapped IPv6 拒绝；MCP runtime 默认禁用，DB enabled 也不能绕过；未声明权限工具拒绝。
- 回归：Multi3 79/79，npm test 413/413，E2E 28/28。
