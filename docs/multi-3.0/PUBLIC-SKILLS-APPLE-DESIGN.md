# Apple Design 公共技能集成

日期：2026-12-06  
提交：8dad865

## 行为

- 新增 `skill_apple_design` 默认公共技能，分类“产品/文档”，默认启用。
- 技能内容来自 Apple WWDC 流体界面/动效/材质/字体/无障碍规则的 Web 转译。
- 可在 `/skills.html` 查看、编辑、停用、删除；保存走 `PATCH /api/settings` 的 `publicSkills`。
- 启用的公共技能会注入：
  - 项目群聊成员/大脑/负责人 system prompt
  - 普通任务 Run 的 goal
  - 手工计划 Run 的 goal
- 技能只作为提示词，不授予文件、终端或网络权限，不能绕过 ReviewGate/预算。

## 验证

```text
tests/public-skills.test.ts       1/1 PASS
tests/public-skills-http.test.ts  1/1 PASS
发布门                            102/102 PASS
```

HTTP 验证：

```text
GET /api/settings          → publicSkills 包含 skill_apple_design，enabled=true
GET /skills.html           → 200，包含“公共技能”
PATCH /api/settings        → 自定义技能持久化，重启读取一致
```

## 已知边界

- 公共技能内容会增大每个 Agent 的 system prompt；默认 Apple 技能已压缩为规则清单。
- Worker 子进程通过 Run goal 继承技能；不单独读取 settings.json。
- 旧 `settings.json` 没有 `publicSkills` 时自动补默认技能；已有技能不覆盖。
