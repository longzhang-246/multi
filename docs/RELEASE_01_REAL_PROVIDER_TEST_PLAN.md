# RELEASE-01 真实 Provider 小规模验收方案

状态 NOT_RUN。2026-11-24 仅核对当前进程环境中 DeepSeek、OpenAI、DashScope 配置入口存在。未读取密钥值，账户权限、余额、服务可达性均待付费授权后的验收。

| Provider | 模型 | 总输入上限 | 总输出上限 | 按公开费率上界 | 申请预算 |
| --- | --- | ---: | ---: | ---: | ---: |
| DeepSeek | deepseek-flash | 30,000 Token | 10,000 Token | USD 0.021，按高峰且无缓存 | USD 0.05 |
| OpenAI | gpt-5.4-mini | 30,000 Token | 10,000 Token | USD 0.0675，标准且无缓存 | USD 0.15 |
| DashScope/Qwen | 待确认型号及计价 | 本轮 0 | 本轮 0 | 待确认 | USD 0 |

两条验收线合计拟申请 USD 0.20。输入估算为每条 15,000–25,000 Token，输出估算为每条 3,000–7,000 Token。上表上限包含规划、开发、审核和最多一次修复及复审。使用两个全新的微型计算模块 Git 项目，关闭接管、并行和自动重试。每条线先真实规划，再运行单个 Worker 和独立 Reviewer，按需审批一次 Fixer。运行节点测试和 Integrator，核对请求数、Token、费用及 Git 结果。拒绝、超时、余额不足或路由异常即停止。失败类别主要用本地受控 HTTP 夹具复核，避免用额外的付费请求制造错误。

实际付费前须明确批准 Provider、型号与合计预算。执行端须能核实每次请求的输出 Token 上限，并按最坏价格预留下一次请求预算。若现有路由无法证明上述上限或无法锁定模型，保留 NOT_RUN。费用上限是验收计划约束，账户账单由 Provider 结算。

[DeepSeek 官方价格](https://api-docs.deepseek.com/quick_start/pricing/) · [OpenAI GPT-5.4 mini 官方价格](https://developers.openai.com/api/docs/models/gpt-5.4-mini)
