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
