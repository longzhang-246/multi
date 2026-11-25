# Multi 帮助文档变更记录

帮助文档是产品的一部分。每次功能新增、修改、删除，必须同时更新：

- `dashboard/help.html`
- `dashboard/assets/help/` 中的对应截图
- 本文件

发布安装包前运行：

```text
npm run check:help
```

## 2026-11-25 · Multi 2.0.0

### 新增文档

- 完成帮助文档首页：`dashboard/help.html`
- 覆盖：快速开始、群聊界面、新建群、模型与服务商、大脑顺序、群信息、添加成员、群聊规则、任务模式、执行审查、建议群、右侧交付轨道、设置、安全边界、快捷键、常见问题、帮助群、文档同步规则。
- 增加真实界面截图：
  - `01-group-chat.png`
  - `02-group-info.png`
  - `03-add-member.png`
  - `04-new-group.png`
  - `05-suggestions.png`
  - `06-settings.png`

### 新功能同步

- 修复群聊重命名无反应：Electron 不支持 `window.prompt`，改为应用内“重命名群聊”弹窗；已实测改名和恢复。

- 帮助文档新增“4.1 所有模型接入方法”：DeepSeek、OpenAI GPT、Qwen、Codex CLI、Kimi、豆包、WorkBuddy、Claude、OpenAI 兼容自定义，以及通用验证/故障表。
- 帮助文档补充当前模型目录：DeepSeek 3 个、Codex 10 个，以及各服务商来源和“以实时目录为准”的规则。
- Codex 支持读取 `codex debug models` 模型目录，已补充 GPT-6.2、6.1、6、5.6 等 10 个模型；任务/群聊通过 `-m` 指定模型。
- OpenAI 服务商显示为“OpenAI GPT”，使用绿色 GPT 图标；Codex 保留独立黑色图标。
- 群信息模型卡片改为服务商名在上、模型 ID 在下，不再先展示模型 ID。
- 群信息模型卡片增加“移除成员”：只移除群成员关系，不删除 Agent；大脑不可移除。
- 服务商支持自动补充模型：保存 Key/创建服务商后自动读取 `/v1/models`，过滤非聊天模型并补齐缺失模型；设置页增加“自动补充模型”。已有 DeepSeek/OpenAI/Qwen 已补齐。
- 添加成员改为图标卡片，并隐藏已在群里的模型。
- 修复 Dashboard 添加成员权限：允许创建/测试/启用 Agent，允许修改团队。
- 服务商图标补齐：豆包、WorkBuddy、Kimi、通用兜底。
- Kimi K3：验证/聊天 token 放宽，兼容 `reasoning_content`，自动读取 Moonshot 余额。
- 所有已配置模型可作为后置大脑候选；默认顺序仍为 GPT/Codex/Qwen/DeepSeek 优先。
- 启动额度改为后台异步读取，冷启动约 1.6 秒。
- 窗口名称统一为 `Multi`，版本号单独显示。

### 新增帮助群

- 群名：`Multi 使用帮助`
- 已加入 DeepSeek、GPT、Qwen、Kimi K3、豆包、Codex、WorkBuddy。
- 不 @ 时全员回复；建议 @ 指定模型。
- 专属帮助提示，只回答 Multi 使用问题，不改源码、不执行代码任务。

### 文档维护规则

1. 新按钮/入口必须补章节和截图。
2. 改流程必须同步改步骤、规则和 FAQ。
3. 改权限/额度/模型顺序必须同步改“安全边界”和“大脑顺序”。
4. 删功能必须移除或标记废弃，不能保留错误说明。
5. 每次变更在本文件追加记录，写明日期、版本、变更点。
