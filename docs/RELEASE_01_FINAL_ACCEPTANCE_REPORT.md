# RELEASE-01 最终整合与 Windows 验收报告

验收日期 2026-11-24（北京时间）。Multi-AI Studio 1.0.0，Windows x64。

**RELEASE-01 = PARTIAL。** Windows 11 安装版已完成交付验收。Windows 10 实机安装状态为 NOT_RUN，当前 Windows 11 工作站的 Hyper-V 查询返回权限不足，未取得 Windows 10 测试环境。真实 Provider 实战单独标记 NOT_RUN，等待付费批准。

## 整合与构建

| 项目 | 结果 |
| --- | --- |
| 发行分支 | `release/v1.0-integration` |
| 发行工作树 | `E:\codex\Multi-AI-Studio-release-v1.0` |
| 核心整合 | PASS。T001～T006 验收参考提交均为发行祖先，包含 `8cb6939` |
| UI 整合 | PASS。UI-01～UI-05 的五个验收提交均为发行祖先 |
| 合并提交 | `6b1d428`，保留两套测试 |
| 安装版代码 | `b852cc9`，构建产物使用此提交中的应用代码 |
| main | `db227ca37f58c4f789533f23623c0d2caeeba082` |
| 构建工具 | Node.js 20.20.2、Electron 33.4.11、Git for Windows 2.56.0.windows.4、WiX 5.0.2 |

首次打包试运行发现已启用应用认证时，部分页面会在拿到 Electron Dashboard 凭据前请求后端，导致首次引导没有显示。统一等待同一认证初始化后，实际安装版首次引导和页面导航通过。发行版 Supervisor 使用用户数据目录，附带 Node、npm、Git 和 Windows 进程组件。预算及价格配置仅在用户目录缺少对应文件时初始化。序列化数据由现有文件存储初始化和加载器处理。本项目没有 Prisma 或 SQL Migration。

安装器只携带运行清单下的桌面入口、Dashboard、编译后的服务、默认配置、运行依赖及工具。打包目录检查未发现应用用户设置、环境密钥文件、Supervisor 凭据文件、测试执行程序或日志。

## 全量回归

| 命令或专项 | 结果 |
| --- | --- |
| `npm run build` | PASS |
| `npm test` | PASS，最终独立复跑 286/286，失败 0 |
| `npm run ui05` | PASS，调用既有 UI-05 设置、权限和引导验收 |
| `npm run ui03:test` | PASS，覆盖工作区真实 Git 变更、成功和失败路径 |
| `npm run ui04:test` | PASS，覆盖工程规则、审批、错误、缺陷与持久化 |
| 原 UI-05 测试 | 279 项保留。测试文件差异只有 T006 的两个新增测试文件 |

合并后的首轮全量测试 286/286 通过。一次与安装器构建和 Electron 同时运行的复跑为 284/286，失败分别是 R11 的 Worker 提前退出及后台 Orchestrator 的创建耗时断言。日志保留初次结果、失败记录和最终复验。UI-03 专项首次复跑被新手引导遮挡，验收脚本补上实际点击跳过引导，原断言完整保留。

验收覆盖 Agent 生命周期和权限、自动与人工编排、审批、DAG 并行、Run/Task 控制、Reviewer/Fixer/Integrator、Fallback 权限、65/70/75、预算及阻断、工程规则、审计、重启和执行幂等。付费模型调用为零。

## Electron 与 Windows 安装

| 验收项 | 结果 |
| --- | --- |
| 运行环境 | Windows 11 Pro x64，10.0.26100 |
| 全新安装 | PASS，MSI 退出 0，约 29.2 秒 |
| 首启 | PASS，安装版启动至可读取认证 API约 2.97 秒 |
| Electron 页面 | PASS，首页、项目、任务、工作区、工程经验、人工协作、Provider、Agent、预算和软件设置均有真实窗口截图 |
| 显示矩阵 | PASS，浅色、深色各 1280×800、1440×900、1920×1080。测试视口未横向溢出，记录的渲染器未处理异常为 0 |
| 功能 | PASS，在已安装程序创建项目、Provider、Agent，批准计划及任务，启动真实 Scripted Worker，验收并集成 |
| 第二个 Electron 进程 | PASS，读取相同项目、已启用 Agent、已完成 Run |
| 卸载、重装和配置保存 | PASS。MSI 操作均退出 0，重装启动前设置文件哈希一致，重新打开后项目、Agent 和 Run 可读 |
| MSI 升级 | MSI 事务 PASS。0.9.0 安装器夹具 → 1.0.0。原注册表探针误报，MSI 日志核对版本替换成功。清理后使用相同 1.0.0 载荷启动，读回原项目、Agent 和已完成 Run |
| Windows 10 实机安装 | NOT_RUN。当前环境没有可访问的 Windows 10 测试机 |
| 数字签名 | NotSigned。本机检测到的自签名证书属于另一软件，未使用 |
| 真实 Provider | NOT_RUN。仅检查配置入口和制定预算，待用户明确批准 USD 0.20 方案 |

安装包 `Multi-AI-Studio-1.0.0-win-x64.msi`，225,741,516 字节，约 215.3 MiB。

SHA256 `9828dbca9bac7b06f1051ddd9ffbf9fbd60e0f9331000eb0a647c7fef2c72241`

## 已知范围

- 本机验收覆盖 Windows 11。Windows 10 仍需补实际安装和运行记录，完成双平台发布门槛。
- 设置中的 API Key 由 Windows DPAPI 当前用户范围加密和脱敏展示。现有真实 Provider 运行入口从进程环境接收凭据，设置页的 Provider 测试验证配置结构。
- 同版本卸载重装已验证用户文件不受影响。升级测试覆盖 MSI 的版本替换与用户数据保留，旧版夹具只调整 MSI 版本号，应用数据格式由现有文件加载器处理。
- 费用方案见 `RELEASE_01_REAL_PROVIDER_TEST_PLAN.md`。安装、启动与数据目录说明见 `RELEASE_01_USER_GUIDE.md`。截图、交互 JSON、MSI 日志、全量 TAP 和 Git 核验附在交付验证包内。

本轮结束后保留发行分支及交付产物，等待验收。
