# 最终测试结果（e957158）

## 结果

| 测试 | 退出码 | 数量 | 日志 |
|---|---:|---|---|
| Multi3 全量 | 0 | 79/79 PASS | `KEY_TEST_LOGS/r3final2-m3-*` |
| `npm test` | 0 | 413/413 PASS | `KEY_TEST_LOGS/r3-full.log` |
| 六页 E2E | 0 | 28/28 PASS | `KEY_TEST_LOGS/r3-e2e.log` |

E2E JSON 与日志同一轮：

```text
projectId = 358bf115-af82-45ef-9c24-655fab6711fa
```

## 新增反向测试

```text
P0-01：normal PASS、nested PASS、nested orphan UNKNOWN、registered exit 非 PASS、fake count 非 PASS、nested hang TIMEOUT
P0-02：缺 provider/model/version/unspecified 拒绝；版本/撤销拒绝；pricing 真实凭证
P1-02：existing modify Worktree，File Plugin 写入 worktree，原项目不变；10 文件连续写；外部漂移拒绝
P1-04：失败/超时/取消/并行/用户 WIP，原项目不变；close 后才完成
P1-08：IPv4-mapped IPv6 拒绝；MCP runtime 默认禁用；未声明权限工具拒绝
```

## 未证明

```text
真实付费 AI 联考：未调用
Windows VM 安装/升级/回滚：未执行
网络沙箱明确 ACCESS_DENIED：仍 UNPROVEN
正式 2.2.85 数据迁移：未执行
父进程 SIGKILL 后进程树：UNPROVEN
MSI 签名/发布：未执行
```
