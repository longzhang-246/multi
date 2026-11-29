# Multi-AI Studio 2.1.3 正式交付例外清单

- 日期：2026-11-29
- 状态：2.1.3 已安装；正式发布签字待 BOSS
- 原则：以下项目不伪造通过，不删除测试，不把 BLOCKED 改成 COMPLETED

## 一、五个未认证考试单元

| 单元 | 现状 | 原因/证据 |
|---|---|---|
| Qwen Turbo | BLOCKED | 2026-11-29 再次真实重考，仍 HTTP 429 request limit；`docs/evidence/qual-002-qwen-retry.json` |
| Codex default | BLOCKED | Codex CLI 不支持该模型名；CLI 退出失败 |
| WorkBuddy Auto (wb-0) | BLOCKED | 返回 200 但 JSON 结构损坏，严格解析失败；不能把损坏输出算通过 |
| WorkBuddy GLM-5.1 (wb-1) | BLOCKED | WorkBuddy CLI HTTP 502 / 无文本返回 |
| Kimi K3 | BLOCKED | 返回 JSON 截断，无法形成完整交付 |

影响：

- 27 个考试单元中 22 个 COMPLETED，5 个 BLOCKED；
- 不影响安装、启动、预览和其它 Provider 使用；
- 这 5 个模型不应被当作已认证能力派发关键任务；
- 若 BOSS 要求全部认证，必须先修复对应外部账号/CLI/输出限制后重考。

## 二、安装包签名

- 当前：NotSigned；
- 本机只有自签名证书 `CN=AI PLC Assistant Self-Signed`，不是受信任 CA 代码签名证书；
- 没有用自签名冒充正式签名；
- 正式对外发布前应使用受信任代码签名证书重新签名并重新计算 SHA-256。

## 三、D3/D4/D7 技术默认

| 决策 | 已落地的技术默认 | 仍需 BOSS 最终签认 |
|---|---|---|
| D3 | Web-first 成品预览，iframe 真实运行，路径隔离 | 是否增加版本切换/多方案对比 |
| D4 | 安装/升级/备份/旧版回滚；2.1.3 实际安装；旧 2.0.1 启动验证 | 正式发布是否允许覆盖安装、回滚责任人 |
| D7 | Release Manifest 绑定版本/安装包/源码/SHA/测试 | 正式发布签字与例外接受 |

## 四、已完成的正式环境验证

```text
原版本：2.0.1
新版本：2.1.3
安装退出码：0
产品码：{0DD1B280-C13D-4ECA-A007-8B1CCAFE007A}
正式数据：只读副本测试，原始 AppData 未写入
新版本数据副本：项目 1 / Provider 5 / API 全部 200
旧版本回滚：备份 2.0.1 程序 + 同一数据副本可启动
```

证据：

```text
docs/evidence/release-1.0/formal-install-upgrade-rollback.json
docs/evidence/release-1.0/installed-formal-data.json
docs/evidence/release-1.0/rollback-legacy-data.json
```

## 五、结论

2.1.3 是“已安装、可启动、可预览、可多 Provider 调用”的正式候选；5 个外部考试例外和未签名不能算全部关闭。是否接受这些例外、是否正式发布，由 BOSS 最终决定。
