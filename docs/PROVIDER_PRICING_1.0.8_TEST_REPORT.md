# Multi-AI Studio 1.0.8 模型价格与验证测试报告

测试日期为 2026-11-24。分支为 `fix/1.0.8-软件问题`，基线为 `2fdfc57`。代码和测试修改都在 `E:\codex\Multi-AI-Studio-1.0.8-fixes`。验证使用独立临时数据与 Electron 配置，共享现有依赖。

## 根因和修复

- 1.0.8 验证接口已调用预算检查，但 `cost-policy.json` 缺少 `qwen-max`。原连接状态映射又把 `blocked` 显示为连接失败。旧安装使用的配置文件已存在时，桌面启动只在文件不存在时复制配置。所以官方价格目录由程序提供，历史配置可直接读取，无需覆盖。
- 价格按 Provider 类型、模型 ID 和 API 端点匹配。模型列表和设置页可读取价格。设置页新增每百万 Token 的输入、输出和缓存命中单价，支持币种、官方来源、生效日与更新时间。价格和审计历史写入现有独立配置文件，重启后继续生效。非 USD 报价按填入的 USD 换算率进入现有账本。
- 验证使用固定短提示，输入按 128 Token 保守预留，输出请求上限为 32 Token。调用前检查价格及适用的调用数和费用限额。已发请求写入使用量账本，费用按响应使用量和单价计算。无法计算的费用维持未知。
- 设置页分别显示未配置、已配置待验证、认证失败、价格拦截、预算拦截、API 请求失败和验证成功。DeepSeek 原有价格配置及认证状态规则沿用。Qwen、OpenAI、DeepSeek、Claude、豆包及 OpenAI 兼容自定义端点共享验证预算与账本。

## 百炼官方 USD 列表价

| qwen-max | 输入 / 百万 Token | 输出 / 百万 Token | 隐式缓存命中 / 百万 Token |
|---|---:|---:|---:|
| 北京 | 0.345 | 1.377 | 0.072 |
| 新加坡 | 1.6 | 6.4 | 0.32 |

[阿里云百炼 qwen-max 官方详情](https://www.alibabacloud.com/help/en/model-studio/qwen-max)

以上是官方 USD 实时调用报价。真实验证费用依据响应 Token 和该报价计算，账户优惠或结算账单未核验。使用其他币种结算的账户可按对应正式费率配置。其他模型与中转端点需要填写自身适用的官方价目。

## 测试结果

| 测试 | 结果 |
|---|---|
| TypeScript 构建 | 通过 |
| Node 全量测试 | 通过，297/297，0 失败、0 跳过（`node --test --test-concurrency=4 dist/tests/`，130.35 秒） |
| Qwen 北京端点真实调用 | 后端路由与百炼均返回 HTTP 200，设置状态为 `connected`，账本新增 1 条。15 输入 Token、1 输出 Token，按官方列表价计算 USD 0.000006552 |
| 本地 HTTP 和模拟响应 | 覆盖密钥缺失、待验证、401、500、区域价格匹配、零价拒绝、请求前预算阻断、缓存和币种换算、跨重启读取价格及 DeepSeek 成功状态保留 |
| Electron 设置页 | 通过。用本地服务验证未知价格拦截、价格弹窗保存、重新验证成功及显示 USD 费用 |
| Claude、豆包和自定义 API | 模拟响应覆盖 Claude Messages 和 Chat Completions 的协议及 Token 上限。真实账户验证未覆盖 |
| DeepSeek 真实账户 | 连接状态回归使用本地 HTTP 服务，未向 DeepSeek 发送付费验收请求 |

全量测试使用清除 Provider Key 的子进程。首次含全部新增回归的并发测试发现 Qwen 未返回缓存字段时，多出一个值为 undefined 的属性，影响两个旧有调用方的断言。已恢复原有字段结构。该轮还有一条 Orchestrator 耗时断言失败，最终使用四个并行测试进程重跑全量套件。

验收覆盖模型设置、验证与验证费用。新加入设置的 Claude、豆包和自定义端点的 Agent 自动执行适配未纳入本次修改。正式安装及现有用户数据未用于验证。

## 修复提交

| 提交 | 修改 |
|---|---|
| `f5b62a6` | 按端点匹配 Qwen Max 官方报价 |
| `9d09fcb` | 修复预算、验证状态和用量入账 |
| `6fb7a50` | 设置页可编辑价格，持久化并接入通用验证 |
| `acd9ea8` | 新增价格持久化、预算拦截及协议回归 |
| `2dde5b0` | 保留 Electron 设置页验证脚本 |
| `150869b` | 保留 Qwen 无缓存用量时的原字段结构 |

## 修改文件

- 设置页 — `dashboard/index.html`、`dashboard/provider-status.js`、`dashboard/settings.js`
- 价格与账本 — `src/core/cost-policy.ts`、`src/core/cost-report.ts`、`src/core/budget-manager.ts`、`src/core/model-registry.ts`
- Provider 与 API — `src/core/provider-connection-status.ts`、`src/core/provider-probe.ts`、`src/core/providers/qwen-provider.ts`、`src/core/settings-center.ts`、`src/core/types.ts`、`src/server.ts`
- 回归与报告 — `tests/provider-model-verification.test.ts`、`scripts/provider-price-ui-smoke.cjs`、`docs/PROVIDER_PRICING_1.0.8_TEST_REPORT.md`

Electron 冒烟复验可在构建后运行 `node_modules\electron\dist\electron.exe scripts/provider-price-ui-smoke.cjs`，使用临时配置及本地 HTTP 服务。
