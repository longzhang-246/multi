# Multi 3.0 默认插件发布配置验收（6a）

日期：2026-12-06  
代码：b27b2dd + 本次插件矩阵测试  
环境：隔离临时数据目录、scripted 插件夹具

## 原定名单核对

源码、旧交接与台账中可确认的插件只有：

| 插件 | 用途 | 版本 | 权限 | 默认 |
|---|---|---|---|---|
| file-tool | 文件读写/哈希 | 2.0.0 | file.read, file.write | 已安装，未启用 |
| git-tool | Git 状态/分支/日志 | 2.0.0 | git.worktree | 已安装，未启用 |
| test-runner | 单元/集成测试 | 2.0.0 | test.execute | 已安装，未启用 |

“文档插件/知识库插件”仅为后续规划，本版没有实现，不列入发布必需项。

## 默认配置行为

```text
正式 Multi 启动时自动安装 3 个插件
默认 enabled=0
启用前必须通过插件考试
已有数据库只补缺失项，不覆盖已启用/权限配置
```

## 隔离环境实测

| 项目 | 操作 | 结果 |
|---|---|---|
| 默认安装 | 首次启动/ensureDefaults | PASS（3 个，enabled=0） |
| file-tool | hash note.txt | PASS（SHA-256 匹配） |
| git-tool | status | PASS |
| test-runner | unit（真实 release-plugin.test.js） | PASS：沙箱执行通过，产出签名证据 |
| 启用状态持久化 | 查询 DB | PASS（3 个 enabled=1，考试通过） |
| 重启保留 | 同一 DB 再次启动 HTTP 服务 | PASS：仍为 3 个、不重复、不覆盖启用状态 |
| settings3 页面 | GET /settings3.html | PASS（HTTP 200，含 pluginInstallId） |
| 禁用/回滚 | plugin-routes 测试 | PASS（disable/revoke/uninstall） |

## 结论

```text
默认安装配置：完成
file-tool：实测 PASS
git-tool：实测 PASS
test-runner：实测 PASS（真实 Node 测试文件）
文档/知识库插件：未实现，后续版
```

test-runner 首次因夹具缺少测试文件返回 UNKNOWN；补入真实测试文件后沙箱执行与签名证据均通过，可记为 PASS。
