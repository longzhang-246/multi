# Multi 3.0 全页面 Apple Design 审校

日期：2026-12-06  
范围：3.0 页面 20 个 + 旧版隔离检查

## 全量截图

截图目录：

```text
ui-audit/all/
```

总览：

```text
ui-audit/contact-sheet.png
```

## 页面清单与结论

| 页面 | 结果 |
|---|---|
| workbench | 已审，空项目状态修复 |
| projects | 已审，统一卡片/按钮 |
| chat | 本机已免配对，内容页可打开 |
| group-chat | 本机已免配对，内容页可打开 |
| team | 已审 |
| team-center | 已审 |
| results | 已审 |
| settings3 | 已审 |
| task-center | 已审，BOSS 权限空状态修复 |
| requirements | 已审 |
| exam-center | 已审，旧 settings 链接移除 |
| quality-center | 已审 |
| context-center | 已审 |
| experience-center | 已审 |
| release-center | 已审 |
| skills | 已审 |
| provider-center | 已审 |
| preview | 已审 |
| vm-preview | 已审，无图等待态修复 |
| usage | 已审，旧 providers 链接替换 |
| help | 已审 |

## 全站修复

```text
3.0 功能全部进入导航
导航溢出增加“›”滚动按钮
旧 links 清零：settings/providers/agents/moments/liveware/multi3/api
BOSS_REQUIRED 改为权限空状态
工作台无项目不再显示加载中
节点画面无图不再黑块
共享 tokens：字体、焦点、按压、减少动态、透明度、对比度
```

## 旧版隔离

旧版页面仍保留文件，但不进入 3.0 导航：

```text
memory.html
liveware.html
moments.html
remote-access.html
settings.html
providers.html
agents.html
multi3.html
api.html
remote.html
```

3.0 页面已不再链接这些旧页面（脚本检查结果 `old_links=0`）。

## 已知限制

```text
chat/group-chat 内容页需要登录，只审到门禁页
未做深色模式
未做桌面端 4K/移动端逐页矩阵
部分旧页面仍保留独立内联样式，但不在 3.0 导航
```
