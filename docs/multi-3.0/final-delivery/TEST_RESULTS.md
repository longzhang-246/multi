# 最终测试结果（代码 66c3955）

## 环境

```text
Node：v20.20.2
npm：10.8.2
平台：Windows（当前开发机）
```

## 命令与真实结果

| 命令 | 退出码 | 结果 | 日志 |
|---|---:|---|---|
| `npm run build` | 0 | tsc + native sandbox build 成功 | `TEST_LOGS` |
| Multi3 全量（78 个 `dist/tests/multi3/*.test.js`） | 0 | 78/78 PASS | `TEST_LOGS/workerpid-m3-*`、`p107108b-m3-*` |
| `npm test` | 0 | 413/413 PASS | `TEST_LOGS/final-remediation-full2.log` |
| `node tests/e2e/ui-click-e2e.js` | 0 | 28/28 断言 PASS | `TEST_LOGS/final-e2e.log` |
| R9 连续 3 次 | 0/0/0 | 6/6 PASS 每次 | `TEST_LOGS/r9-guard-1..3.log` |

## 关键专项

```text
P0-01 plugin-test-trust：真实 PASS，伪造/无断言/早退/缺收据/被杀非 PASS
P0-02 exam-credentials/plugin-exams/agent-plugin-exams：改分/复制库/改签名拒绝
P0-03 audit-anchor：9 类篡改检测，启动拒绝
P1-03 review-run-binding：RUNNING/FAILED/旧 Run/自审拒绝
P1-05 migrate：WAL committed 进 backup，81 legacy review 保留，34 可证明
P1-06 plugin-routes：enable/disable/runs/权限/撤销/卸载独立核对
P1-07 delivery-flow：modify/delete/replace/未变
P2 budget/plugins：幂等、plugin_usage、撤销计数、owner_pid
```

## E2E 说明

当前 Edge target 在输出 `ok=true` 后偶尔不退出，测试进程需终止；断言已全部通过。该限制没有写成产品通过项。

## 未证明

```text
真实付费 AI 联考：未调用
Windows 隔离 VM 安装/升级/回滚：未执行
网络沙箱明确拒绝：仍为 UNPROVEN
正式 2.2.85 数据迁移：未执行
MSI 签名/发布：未执行
```
