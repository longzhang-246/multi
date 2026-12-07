# Multi 3.0 内测发布 RC7

> 内部测试版。未签名，不得作为正式对外生产包分发。

日期：2026-12-06  
版本：`3.0.0-internal-rc7.1`  
分支：`upgrade/3.0.0`  
旧版 main：`db227ca`（未覆盖）  
发布门：`130/130 PASS`

## 发布内容

```text
3.0 全部功能入口已放开
旧版 2.2.85 独立保留，不覆盖
独立 data/ 与端口 7791
并行升级，可回退
```

## 3.0 可见功能

```text
工作台 / 我的项目 / AI 群聊 / AI 团队 / 我的成果 / 设置
任务中心 / 需求管理 / 考试中心 / 质量审查 / 上下文中心
成本与经验 / 发布中心 / 技能库 / 节点画面
Provider / 预览 / 帮助
```

后续由 BOSS 决定隐藏项。

## 旧版隔离

以下旧页面不进入 3.0 导航，仍由 `LEGACY_UNAVAILABLE` 拦截：

```text
memory.html
liveware.html
moments.html
remote-access.html
```

## 安装/运行

解压 `multi-3.0-rc.7-portable.zip`，运行：

```text
start-multi3.cmd
```

浏览器：

```text
http://127.0.0.1:7791
```

要求 Node.js 20。

## 升级方式

```text
旧版目录与数据保持不动
3.0 使用独立目录和 data/
先验收 3.0，再复制旧数据到 3.0 副本迁移
失败直接回退旧版
```

详见 `UPGRADE-PLAN.md`。

## 已知限制

```text
未签名
无 MSI
无开始菜单/注册表安装
需要 Node.js 20
实时节点画面依赖 Hyper-V 抓屏辅助
```

## 发布门

```text
files=130
pass=130
fail=0
```

## 证据

```text
docs/multi-3.0/MASTER-REMAINING-TASKS.md（17/17 CLOSED）
docs/evidence/real-ai-acceptance.json
docs/evidence/vm-os-isolation.txt
docs/evidence/vm-os-isolation.png
```


## 安装结果

```text
安装目录：%LOCALAPPDATA%\Programs\Multi 3.0
桌面快捷方式：Multi 3.0.lnk
启动验证：HTTP 200
旧版程序：已移入回收站
旧版数据：保留，未删除
```
