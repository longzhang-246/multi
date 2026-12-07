# Q002-R 官方运行产物的源码恢复

## R001–R003 追溯与差异

在现有 Git 共同仓库检查 122 个本地分支、38 个 worktree、481 个 reflog 提交以及 4 个不可达提交。未发现可用 tag、stash 或远程。查询了媒体与富界面路径的提交历史，检查了 Multi 开发目录、发布与预部署目录、历史压缩交接包、安装备份、工作区及临时目录。无生产后端可用 source map。高可信部署记录在 Q002 报告及交接中，详见审计分支 c292078。历史 2.0.0 MSI 和 754e501 的纯源码构建都少于正式版实际功能，未认定为完整原始源码。

维护候选位于 E:/codex/Multi-AI-Studio-recovery，分支 recovery/r001-unified-baseline。同一 Git 主仓库为 E:/codex/Multi-AI-Dev-Console。基线提交 754e501b2204a706e9422e07005143c39f271a06 含依赖锁、TypeScript 构建、测试和 WiX 布局，但其 Typescript 后端与正式版只部分重合。

[逐文件清单](../recovery/release-files.json) 记录 194 个活跃应用文件的用途路径、恢复输入及 SHA-256。

| 分组 | 对照范围 | 来源及置信度 |
|---|---|---|
| 后端 | 120 个 dist/src 文件 | 62 个由基线 TypeScript 重建并逐字节吻合。58 个与原始候选构建不同，由已校验正式产物恢复。正式行为可追溯，原始 TypeScript 的来源未确认。 |
| 富界面 | 51 个 dashboard 文件 | 直接恢复已安装的 HTML、CSS、JS、资源。17 个页面均通过正式 HTTP 的字节比对。 |
| Electron | 3 个 desktop 文件 | 来自已校验正式版 JavaScript 文件。候选实际运行打开页面。 |
| 配置、资源、工具、应用元数据 | 20 个文件 | 保留正式包原字节，包括重复嵌套目录；未引入用户配置或密钥。外部工具可执行文件已恢复，原生辅助工具的独立构建此轮未验证。 |
| 分发运行环境及嵌套旧产物 | 12503 个文件 | 由已校验发布快照提供，包含 Electron/Node/Git、运行依赖和历史嵌套 dist。未把这一组当作源码重建结果。移除其中旧副本前须核对加载引用。 |

## 正式版功能档案

- [HTTP 和页面实测](evidence/q002-r-http-inventory.json) 记录正式运行中的 17 个页面，全部 200 且与恢复文件相同。10 条选定只读 API 均返回 200。未保存项目正文、用户配置、认证值或消费记录。
- [后端路由定位索引](evidence/q002-r-api-routes.txt) 提供 166 处声明与鉴权条件，源文件为恢复的 dist/src/server.js。动态路径按原正则登记。条件数量与独立接口数量不同。
- 群聊与总指挥由 group-chat.html、group-chat.js、server.js、collaboration、plan-store、ai-planner、plan-validator、ai-plan-repair 和各 Provider 适配器提供。涵盖群成员、方案、进度、确认、派发、对话历史和附件。
- 任务创建、调度、执行与修复由 scheduler、orchestration-service、orchestrator、run-queue、agent-runtime、worker、workspace、test-runner、failure-handler、delivery-contract 等实现。可用性来自代码和现有只读接口，未在候选版执行带模型的任务。
- 适配分发包括 GPT/OpenAI、Codex、DeepSeek、Qwen、Claude、Scripted，以及 UI 与 Probe 支持的自定义服务商、豆包、Kimi 和 WorkBuddy 连接。模型健康及付费调用未验证。
- 工程经验与会话执行记录由 engineering-rules、agent-memory、memory-extractor、project-log、project-session-log、run events 提供。上下文由 context-manager、context-config、agent-handoff-coordinator 提供。额度及费用涉及 budget、cost-policy、quota-bridge、workbuddy-quota、Provider 验证和统计页面。
- 其他恢复模块包括即梦、方舟媒体、MCP、文档读取、图片和 PPT、远程连接、研究、技能、创意、动态和实时工具。页面列表见 HTTP 实测证据，全部模块路径见清单。外部服务联动未调用。
- 桌面包括群聊主窗口、设置窗口、额度窗口、托盘、IPC、剪贴板和 Supervisor 启动。数据由 state.json、events.jsonl、安全设置和项目文件构成。浅色和深色样式保留原字节，未各自完成窗口交互验收。

## R004–R007 恢复、组装及保护

- 在原工作树及独立检出的工作树中编译和组装。12697 个既有文件逐字节匹配已校验快照，新增静态 build-origin.json 记录实际 Git SHA、版本、TypeScript 基线和供应件指纹。两个组装的 build-origin SHA-256 均为 F39CB80F8AF67873C00A3AF1B6F1B8190A34EB2CDF6814EACA0E93B63FB205CD。构建来源提交 d36af40607ee9c3289ed161e08fdea6edd65aaca。两次共用已有依赖目录，未做独立下载依赖重建。
- 用 npm run build 编译，再执行 node scripts/build-recovery-candidate.js <Q002 已验证的备份根目录> <全新输出目录>。脚本要求干净 Git 工作树、固定分发清单哈希、每项输入哈希及全新路径，不修改正式路径。候选包查询路径为 /build-origin.json。历史 MSI 布局入口为 node scripts/windows-msi-layout.js <候选目录> 2.0.1 <临时 WXS 路径>，WiX 5.0.2 成功生成未签名、未安装的候选 MSI。旧打包入口在本恢复分支主动拒绝执行，防止绕过候选输入验证。
- [候选 Electron 证据](evidence/q002-r-electron-smoke.json) 使用全新 profile，从恢复候选 EXE 验证项目列表、群聊、API、设置，0 个观察到的渲染异常。Q002 另已从安装回滚点验证相同页面。
- 用候选 StateStore 对已校验备份的临时副本读入 schema 2，得到 14 个项目、128 项任务。状态与日志文件哈希读前后相同，保留 6 条重复编号记录。此验证不加载正式账户密钥或启动生产任务。
- 完整工程源码、原生供应件重建、两主题交互、恢复后跑完整任务和迁移、Git 稳定分支切换以及正式发布均未验收。未确认正式唯一基线。

候选安装包为 E:/codex/work/q002-r-build/Multi-2.0.1-recovery-unreleased.msi，223597548 字节，SHA-256 D8CC9C1263158CAFC92630DA12ED485ECA087111FE8A1E8C269C1BB5EA0C7FD5。数据配置未打入安装包。双次可重复校验覆盖安装内容及构建来源文件，未声称 WiX 安装包本身二进制可重复。

## R008 与下一步

Q001 12 项发现继续保留在 1ed40ef 和 c292078。正式数据中的重复编号仅做只读确认，未修改或判断为重复执行。恢复阶段未修任务状态、验收假通过或 SSE。用候选文件在独立环境重新验证了 Q001-001、002、003：状态写入中断产生 [1,2,2]，空测试判为通过，SSE 在 1001 条场景仍漏一条且无续传 ID。见 evidence/q002-r-known-issues.json。其余九项仍保留，未全面重验。

下一步在候选上补齐生产配置与运行的隔离对照，按全部 Q001 问题逐一登记传统与恢复来源。对 58 个非匹配后端文件继续从历史补丁和编译件还原维护来源，明确每个输出的唯一编辑入口。只有在来源及功能测试证明一致后，才能将该分支作为唯一发布基线并替代历史打包入口。P0 修复先建立持久化故障复现、事件与任务执行对账、迁移和回滚测试，再进入验收假通过、质量门禁和 SSE。
