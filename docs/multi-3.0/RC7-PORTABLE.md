# RC7 内部测试便携包

日期：2026-12-06  
状态：未签名，仅内部测试  
标签：`v3.0.0-rc.7`  
依赖：Windows + Node.js 20

## 启动

```text
start-multi3.cmd
```

浏览器：

```text
http://127.0.0.1:7791
```

## 已验证

```text
npm ci --omit=dev 成功
服务启动成功
GET /api/health → 200
测试后已关闭进程
```

## 内容

```text
dist
dashboard
native
tools
生产 node_modules
RC7 说明
启动脚本
```

不包含：

```text
API Key
证书私钥
用户数据
正式签名
```

## 限制

```text
未签名，Windows 可能提示未知发布者
依赖目标机器已安装 Node.js 20
不是 MSI，不写注册表/开始菜单
仅用于内部验收，不作为正式生产发布
```
