# Windows 执行节点 Job 配置

日期：2026-12-06  
适用：`dist/src/worker/node-agent.js`

## 节点配置

```json
{
  "nodeId": "node-01",
  "controllerUrl": "https://192.168.247.1:9446",
  "controllerFingerprint": "AA:...:BB",
  "certificateFile": "node.pem",
  "privateKeyFile": "node-key.pem",
  "caFile": "ca.pem",
  "receiveTasks": true,
  "runCodexFixture": false,
  "runJobs": true,
  "resetAfterJob": true
}
```

- `receiveTasks=true` 才轮询任务。
- `runJobs=true` 支持 `run-approved-job`。
- `resetAfterJob=true` 在结果成功回传后删除节点任务副本；失败/不确定状态保留现场。
- `runCodexFixture=true` 只用于固定 Codex fixture 验收。
- 证书/私钥/CA 必须是节点本机文件，节点以普通账号 `MultiWorkerDev` 运行。

## 支持的操作

```text
heartbeat
receive-approved-copy
run-approved-codex-fixture（可选）
run-approved-job（runJobs=true）
```

## Job Grant 约束

控制器审批 grant 必须包含：

```text
operation=execute
projectId/taskId/runId/agentId/planVersion/approvalId/nodeId/fencingToken
snapshotSha256
allowedPaths
network=deny|approved-only
budgetCents
timeoutMs
executable
args
```

节点执行前验证：

```text
grantHash == sha256(canonicalJson(grant))
审批授权 / 节点在线 / 项目绑定 / lease / fencing
executable basename 在白名单：
  node.exe npm.cmd npx.cmd git.exe python.exe pyinstaller.exe codex.exe codex.cmd
禁止 shell
allowedPaths 不能是绝对路径或包含 ..
timeoutMs 100..1800000
```

执行后：

```text
不确定 STARTING / 部分副本：记录 TASK_REQUIRES_RECOVERY_REVIEW，进程退出等待人工处理，不自动重放
```


```text
修改必须落在 allowedPaths
结果/日志写入 journal
结果和产物回到控制端
不确定 STARTING 不自动重放
```

## 当前未完成

```text
控制器 UI/API 创建通用 job
构建/测试/运行/EXE 任务模板
实时阶段日志
运行中取消
预览
断线/崩溃恢复
执行环境重置
```

节点 Job 执行器本身已通过本地 E2E：快照 → Job Object → 修改声明文件 → 结果回传。
