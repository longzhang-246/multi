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
画布   #e9efea 鼠尾草绿
面板   #ffffff 22px 圆角，双层柔和投影
卡片   #ffffff 18px 圆角，1px #e6ece8 描边

主色   #27745b（hover #1f5d49）
浅底   #e7f1ec
文字   #1b2a24 / #4f6359 / #7f9188
分隔线 #e6ece8 / #d8e2dc

字阶   页面标题 26px 640 -0.024em
       卡片标题 14px 620 -0.012em
       正文     13px 400 行高 1.62
       辅助     11.5px 500 +0.008em
       指标数字 26–30px 620 等宽数字

间距   只允许 4 / 8 / 12 / 16 / 24 / 32 / 48
按钮   主（实心绿）/ 次（白底描边）/ 幽灵 / 危险，统一 34px 高
       按下 scale(0.97)，过渡 120–160ms
```

## 三、硬性约束

1. **不要改 `dashboard/group-chat.html` 和 `dashboard/group-chat.js`**
   这两份是用户明确要求保持原样的页面（右侧含 LIVE CODE 视频面板）。

2. **不要整体替换 `dashboard/*.html`**
   这些页面里带业务逻辑（调用 `/api/v3/*`、`/api/manual/*`）。重写样式请只动 CSS 层。

3. **不要在页面里写死颜色**
   优先用 `var(--ui-*)` 或上面表格里的值；新增页面请引用 `skin.css` 的类名。

4. **导航是运行时注入的**
   `dashboard/ui/shell.js` 会创建 `#mdcRail`（顶部导航）并 `appendChild` 到 `body` 末尾，用 `position: fixed` 定位。`body` 需要预留 `padding-top: 58px`。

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
