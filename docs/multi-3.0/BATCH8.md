# Multi 3.0 第八批检查点

| 工作 | 状态 | 实测与限制 |
| --- | --- | --- |
| File Plugin | TESTED | 隔离项目验证了读写、哈希、签名删除审批、跨项目拒绝，以及两个 OS 进程更新同一旧版本时只接受一个。异常崩溃后的文件和数据库联动回滚仍需验证。 |
| Git Plugin | TESTED | 隔离仓库完成真实分支、暂存、提交、Diff 和日志。拒绝 push、merge 和路径越界。生产运行仅支持由服务创建的独立工作区。 |
| Test Plugin | TESTED | 真实 Windows 进程执行 TypeScript 和 Node 测试，覆盖失败、修复、超时、普通假报告和撤销。Node 测试事件由受测进程发出，不能作为恶意测试代码条件下的独立真实性证明。 |
| 统一门禁和迁移 | IMPLEMENTED | 加法建表保留历史。服务端会话绑定项目和认证，执行令牌一次性消费，旧 Host 拒绝加载。仅运行固定哈希的三个内置插件。 |
| Windows 资源隔离 | IN_PROGRESS | 真实 AppContainer 已启动，配置 Job Object 的 CPU、内存和进程限制。恶意测试探针仍需逐项复测，特别是子进程探针的挂起。 |
| AI 联合考试 | BLOCKED | 已验证服务端对请求答卷评分。三个项目使用 Scripted 测试身份，真实 Provider 未获授权。 |
| 完整反向矩阵与独立验收 | IN_PROGRESS | 当前证据覆盖的测试以原始日志为准，GPT 独立验收待执行。 |

数据库和项目文件的权限边界依赖可信宿主和 AppContainer。File/Git 的读写发生在服务端，测试代码在 AppContainer 读取隔离副本。测试候选仅支持 Node 内置测试格式，TypeScript 编译为无产物校验。Windows 启动使用 [Microsoft AppContainer 文档](https://learn.microsoft.com/en-us/windows/win32/secauthz/implementing-an-appcontainer) 中的进程属性。


## Windows 隔离复测

文件探针单独运行时成功阻止读取宿主数据库。Node 子进程探针挂起后由 Job Object 以退出码 124 终止。网络探针先检查本地监听，再对宿主的真实回环监听发起连接，收到 Winsock ETIMEDOUT。宿主连接作为阳性对照，并计数确认没有测试进程连接到监听器。回环绑定调用曾成功，因此仍需进一步验证监听接入、其他网络接口和网络能力边界。保留早期失败断言和原始日志。

撤销现在在同一个数据库事务内释放未消费授权的锁及预算。反向测试检查无考试记录的成员、只读岗位写入、已撤销授权重放，以及重新启用后重新考试。
