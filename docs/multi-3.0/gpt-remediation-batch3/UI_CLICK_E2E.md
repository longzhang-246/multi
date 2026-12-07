# UI 点击级 E2E 记录

日期：2026-12-02  
脚本：`tests/e2e/ui-click-e2e.js`  
结果：**通过（项目创建/工作台/团队/成果读取）**

## 方式

- 隔离临时数据目录，不接触正式数据库。
- Edge headless + DevTools Protocol。
- 使用 admin token 的 CDP 额外 HTTP 头。
- 真实点击 `#create` 创建项目。
- 直接打开隔离 SQLite 核对数据。
- 注入两个合法考试档案和一份真实交付文件。
- 读取页面 `document.body.innerText` 验证显示。

## 结果

```text
projectCreated: true
agents: 2
profiles: 2
deliveries: 1
artifacts: 1
workbenchShowsProject: true
teamShowsMembers: true
resultsShowsFile: true
```

脚本输出：

`UI_CLICK_E2E.json`  
`UI_CLICK_E2E.log`

## 真实文件

```text
result.txt = "real UI result"
SHA-256 与页面显示比对通过
```

## 未完成

- CDP `Page.captureScreenshot` 在该 Edge headless target 上持续超时，未生成点击后的新截图。
- 需求冻结/变更、群聊 @、设置保存、成果下载还未做点击链。
- 六页静态截图是上一轮加载截图，不是点击后的状态截图。

## 结论

```text
项目创建点击 + SQLite 验证：PASS
团队非空数据读取：PASS
成果真实文件读取：PASS
完整六页点击矩阵：未完成
```

## 2026-12-03 增补

真实点击并通过 SQLite 核验：

- 设置页：全局预算 123、最大并发 4，保存后 runtime_settings 读回一致。
- 项目页：编辑按钮 + prompt，项目名变为“UI Click 已编辑”，数据库一致。

结果：settingsClicked=true，projectEdited=true。
仍缺：需求冻结/变更、群聊发送/@、成果下载点击。CDP 点击后截图仍不可用。

## 2026-12-03 群聊点击

- 创建群聊点击通过。
- 勾选成员、填写内容、发送并派发通过。
- SQLite：conversations=1，messages=1，dispatches=1。
- chatClicked=true。

## 2026-12-03 需求创建点击

- 需求页填写原始需求并点击创建。
- SQLite requirements.original_text 核验通过。
- requirementClicked=true。

## 2026-12-03 成果下载点击

- 修正成果页错误链接：/api/v3/projects/:id/preview/:path。
- 点击下载/预览，页面显示真实文件内容 real UI result。
- 增加 X-Content-SHA256。
- 路径穿越返回 404。
- resultsDownloadClicked=true。

## 2026-12-03 需求冻结点击

- 选中需求列表项。
- 真实 Ed25519 BOSS 审批签名。
- 页面填冻结版本/JSON/审批 ID，点击冻结。
- SQLite requirement_versions.status=FROZEN。
- state_registry Requirement=FROZEN。
- requirementFrozen=true。

## BOSS 签收点击

- 根因：results.html 的 api() 忽略 options，POST 变成 GET，导致 404 NOT_FOUND。
- 修复 api(p,o) 后点击签收：POST 200，DELIVERED，accepted_by=ui-delivery-boss。
- deliveryAccepted=true。

## 需求变更审批点击

- 页面提交变更申请。
- 真实 Ed25519 BOSS 审批 CHANGE_REQUEST。
- 点击审批：change APPROVED，新 requirement version FROZEN，旧版 SUPERSEDED。
- Plan 使用新冻结版本。
- changeApproved=true。

## 预览点击验证口径

- 真实点击成果页预览链接。
- 当前 Edge 环境点击后页面不导航（headless/非 headless 均观察到）。
- 因此点击后对该链接 href 执行同页 fetch，验证真实文件内容与 API 响应。
- 这不是页面跳转验收，是“链接可点击 + 目标内容真实”的折中；已在证据中注明。

## 交付验证点击

- 在 Workbench 的 ACTIVE Plan 上点击“验证交付”。
- 调用 POST /api/v3/projects/:id/deliveries/verify。
- 真实扫描 result.txt、校验 SHA-256。
- PASSED 后跳转成果页。
- E2E 断言 deliveryVerifiedByClick=true。

## 成员领取点击

- multi3.html 选择 READY 任务。
- 点击“领取任务”，prompt 返回 ui-dev。
- POST /api/v3/tasks/:id/claim 真实创建 Run。
- 任务进入 RUNNING，E2E 断言 memberClaimClicked=true。
- 不点击完成，不伪造执行结果。

## 独立审查点击

- 前置夹具：reviewable 任务 COMPLETED + task_run(ui-review-run)，不是点击伪造完成。
- 选择 reviewable → 指派审查(ui-rev) → 开始审查 → 提交 APPROVED。
- 断言 reviewer_assignments=APPROVED，reviews.decision=APPROVED。
- E2E 断言 memberReviewClicked=true。

## 插件管理点击

- settings3 输入 file-tool，点击安装。
- 点击考试，plugin_exams.passed=1。
- 点击停用，plugins.enabled=0。
- confirm=true 后点击紧急撤销，UI 显示“已撤销，取消运行”。
- E2E 断言 pluginUiInstalled/Examined/Disabled/Revoked=true。

## 插件权限点击

- 点击权限按钮，prompt 返回 file.read。
- PATCH /api/v3/plugins/file-tool/permissions。
- plugin_permissions 只剩 file.read。
- 改权限会使旧考试失效，这是安全预期；E2E 断言 pluginUiPermissions=true。

## 插件卸载点击

- 最后点击卸载，confirm=true。
- 修复真实 FK 缺陷：卸载按 grants/locks/runs/exams/agent_exams/usage/permissions/epochs 顺序清理，活跃 Run 拒绝。
- plugins 行消失，E2E 断言 pluginUiUninstalled=true。
