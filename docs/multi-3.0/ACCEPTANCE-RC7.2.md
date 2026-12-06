# Multi 3.0 内测验收记录 RC7.2

日期：2026-12-06  
方式：代替用户对已安装版本做真实冒烟测试

## 通过项

### 服务

```text
GET /api/health → 200
appVersion=3.0.0
```

### 页面

20 个 3.0 页面全部 HTTP 200：

```text
workbench / projects / chat / group-chat / team / team-center
results / settings3 / task-center / requirements / exam-center
quality-center / context-center / experience-center / release-center
skills / provider-center / preview / vm-preview / usage / help
```

共享资源：

```text
/ui/tokens.css → 200
/ui/shell.js → 200
/api/state → 200
/api/v3/projects → 200
```

### Provider 真实连接

```text
Provider：DeepSeek
HTTP：200
模型：deepseek-flash
延迟：340ms
计费：0.00001275 USD
verification：model_call
```

### 项目

```text
POST /api/v3/projects → 201
workbench 读取 → 200
项目关闭 → CLOSED
测试项目已从数据库清理
```

## 测试中发现并修复

```text
默认本机启动时 actor 被当成 DASHBOARD
→ 创建项目返回 403 BOSS_REQUIRED
修复：本机无登录模式使用 local-dashboard/BOSS
```

修复后项目创建、读取、关闭全部通过。

## 未覆盖

```text
完整 AI 开发任务（只做 Provider 真实连接，未跑完整改码）
Worker Job 全链（先前 RC7 已单独验证，安装版未重跑）
旧数据迁移
签名/MSI
```

## 结论

```text
内测版可启动、可建项目、Provider 可真实调用
主要页面可访问
发现并修复了默认本地身份阻塞
```


## 安装版复测

```text
安装目录复测：health 200
20 页面复测：0 失败
项目创建：成功
工作台读取：成功
项目关闭：CLOSED
测试项目已清理
DeepSeek Key 迁移后：hasKey=true
```
