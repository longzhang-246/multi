# UI 设计层说明（给接手改样式的同学）

> 本文件由当前维护者写入，目的是避免多人同时改界面时互相覆盖。
> 改 `dashboard/` 之前请先读完本文。

## 一、现状

界面是**原生 HTML/CSS/JS**，没有框架。样式分三层：

| 层 | 位置 | 说明 |
|---|---|---|
| 1. 基础变量 | `dashboard/ui/tokens.css` | 由服务端在 `<head>` 末尾**自动注入**，页面无法控制加载顺序 |
| 2. 统一设计层 | `dashboard/ui/skin.css` | 本项目当前的视觉规范，**以 `!important` 覆盖**上一层 |
| 3. 页面自带样式 | 各 `*.html` 内的 `<style>` | 老页面遗留，部分仍写死颜色 |

### 关键点：skin.css 是内联注入的

`skin.css` 目前**内联在 32 个页面的 `<body>` 末尾**（`<style id="skin-override">`），不是 `<link>`。

原因有两个：

1. 服务端会在 `<head>` 末尾自动追加 `tokens.css`，用 `<link>` 会被它压住；
2. Electron 会缓存静态 CSS，`<link>` 改动不刷新。

**所以：修改 `dashboard/ui/skin.css` 之后，必须同步更新每个页面里那段内联样式**，否则页面不会变。仓库里的内联内容与 `skin.css` 是同一份拷贝。

## 二、设计规范（改样式请遵守）

```
画布   #f5f5f7 中性浅灰
面板   #ffffff 20px 圆角，无描边，双层柔和投影
卡片   #ffffff 20px 圆角，靠投影浮起

主色   #0071e3（hover #0058b8）——全站唯一强调色
浅底   #e8f1fd
文字   #1d1d1f / #515154 / #6e6e73
分隔线 #e8e8ed / #d2d2d7
状态   成功 #1d7a34 / 警告 #b25000 / 危险 #c4281c

字阶   页面标题 30px 700 -0.026em
       章节标题 19px 650 -0.016em
       正文     14px 400 行高 1.55
       辅助     12px 500 +0.008em
       指标数字 26–30px 620 等宽数字

间距   只允许 4 / 8 / 12 / 16 / 24 / 32 / 48
按钮   主（实心蓝）/ 次（浅灰）/ 幽灵（蓝字）/ 危险，胶囊形，36px 高
       按下 scale(0.97)，过渡 120–160ms
输入框 浅灰填充，聚焦变白 + 蓝色光圈
```

## 三、硬性约束

1. **不要改 `dashboard/group-chat.html` 和 `dashboard/group-chat.js`**
   这两份是用户明确要求保持原样的页面（右侧含 LIVE CODE 视频面板）。

2. **不要整体替换 `dashboard/*.html`**
   这些页面里带业务逻辑（调用 `/api/v3/*`、`/api/manual/*`）。重写样式请只动 CSS 层。

3. **不要在页面里写死颜色**
   优先用 `var(--ui-*)` 或上面表格里的值；新增页面请引用 `skin.css` 的类名。

4. **导航是运行时注入的**
   `dashboard/ui/shell.js` 会创建 `#mdcRail`（毛玻璃顶栏，只放 工作台 / 我的项目 / AI 群聊 / AI 团队 / 我的成果 / 设置）和 `#mdcRailMenu`（“更多”下拉菜单，放 3.0 全部功能与 Provider/预览/帮助），都 `appendChild` 到 `body` 末尾，顶栏 `position: fixed`。`body` 需要预留 `padding-top: 58px`。新增导航项请改 `shell.js` 的 `NAV`，“3.0 全部功能”分组之后的项目自动进“更多”菜单。

## 四、分支与提交

- 目标分支：`main`
- 提交信息用中文，格式：`feat(ui): …` / `fix(ui): …`
- 一次提交只做一件事，方便回滚

## 五、本地验证方式

```bash
npm install
npm run build          # tsc + 插件沙箱
npm start              # 启动桌面端
```

或直接起服务只看页面：

```bash
node dist/src/cli.js serve
# 打开 http://127.0.0.1:7791/workbench.html
```

> 注意：`cli.js serve` 模式**免令牌**，方便直接调接口；桌面端启动时由 `desktop-shell/main.js` 负责拉起服务。

## 六、已知遗留问题

- 部分老页面（`settings.html`、`usage.html`、`liveware.html` 等）自带 `<style>` 里还有历史配色，靠 `skin.css` 的 `!important` 压着，没有彻底清理
- `dashboard/ui/studio.css` 是早期尝试，**已被 `skin.css` 取代**，保留仅为历史参考，不要再引用
