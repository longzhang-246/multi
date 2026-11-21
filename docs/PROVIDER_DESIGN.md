# Provider 接入设计（DeepSeek / Codex）

> 目标：用同一套任务/事件/验收协议驱动不同模型，同时保留各家认证、工具能力、限流和沙箱差异。

## 1. 结论先行（2026-11-21 实测）

| 项目 | 结果 |
| --- | --- |
| Codex CLI | 存在：`C:\Users\user\AppData\Local\OpenAI\Codex\bin\a159911ff70742e9\codex.exe`，版本 `codex-cli 0.166.0-alpha.6` |
| Codex 登录 | `codex login status` 输出 `Logged in using ChatGPT` |
| Codex 非交互调用 | `codex exec` 可启动，但第一次真实调用返回 **usage limit**，恢复时间 `Nov 22nd, 2026 6:09 PM`，未产生代码 |
| DeepSeek API | 端点 `https://api.deepseek.com` 可达；无 `DEEPSEEK_API_KEY`；无 Key 请求返回 401 |
| DeepSeek 实际调用 | **未验证**（阻塞：没有项目自己的 API Key） |
| 本地模型 | 未安装 Ollama / LM Studio；`127.0.0.1:11434` 不可达 |
| npm 官方源 | 当前网络不通；使用 `registry.npmmirror.com` 成功安装依赖 |
| Docker | CLI 存在，Docker Desktop 守护进程未启动 |

**因此本轮不能声称“真实 DeepSeek/Codex 双 Agent 已完成”。** 原型使用 `scripted` Provider 验证调度、隔离、真实测试与恢复；Provider 适配器已实现并通过离线测试，等额度/Key 恢复后可直接切换。

## 2. 统一接口

```ts
export interface Provider {
  readonly id: string;
  readonly kind: 'codex' | 'deepseek' | 'scripted';
  health(): Promise<ProviderHealth>;
  run(ctx: ProviderRunContext): Promise<ProviderResult>;
}

export interface ProviderHealth {
  available: boolean;
  authenticated: boolean;
  reason?: string;
  retryAt?: string;
  version?: string;
}

export interface ProviderRunContext {
  task: Task;
  workspacePath: string;
  signal: AbortSignal;
  prompt: string;
  log: (event: ProviderEvent) => void;
  checkpoint: (data: unknown) => void;
}

export interface ProviderResult {
  ok: boolean;
  summary: string;
  errorCode?: 'quota' | 'auth' | 'timeout' | 'network' | 'provider_error';
  retryable?: boolean;
  sessionId?: string;
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number };
  rawLogPath?: string;
}
```

Provider 不允许直接修改任务状态，不允许宣布验收通过。

## 3. Codex Adapter

### 3.1 发现与健康检查

查找顺序：

1. 环境变量 `CODEX_EXE`；
2. `%LOCALAPPDATA%\OpenAI\Codex\bin\*\codex.exe` 中最新版本；
3. `PATH` 中的 `codex`（V1 不依赖 PowerShell 脚本，直接调用 exe，避免 ExecutionPolicy）。

健康检查：

- `codex --version` → 解析版本；
- `codex login status` → 包含 `Logged in` 即已认证；
- 检查 `%USERPROFILE%\.codex\auth.json` 存在只能作为辅助，不能读取/记录内容；
- 额度状态无法预检，只能在失败时识别。

### 3.2 调用参数

```text
codex exec
  --ephemeral
  --json
  --sandbox workspace-write
  -C <workspacePath>
  -o <lastMessagePath>
  <prompt>
```

说明：

- `--ephemeral`：不在磁盘保留会话，避免污染用户已有 Codex 会话；
- `--json`：JSONL 事件，便于 Dashboard 实时显示；
- `--sandbox workspace-write`：只允许写工作区；不使用
  `--dangerously-bypass-approvals-and-sandbox`；
- 不使用 `--full-auto`/绕过审批；
- 不读取或复制用户的 `auth.json`，使用 Codex 自身登录态。

### 3.3 JSONL 事件归一化

| Codex 事件 | 归一化 |
| --- | --- |
| `thread.started` | `provider.session_started` |
| `turn.started` | `provider.turn_started` |
| `item.started` / `item.completed` | `provider.item`（命令/文件变更/消息） |
| `message` | `agent.message` |
| `error` | `provider.error`（识别 quota/auth） |
| `turn.failed` | `provider.failed` |
| `turn.completed` | `provider.completed` |

原始 JSONL 完整保存到 `runs/<runId>/codex-events.jsonl`。

### 3.4 错误分类

- 文本包含 `usage limit` → `quota`，`retryable=false`，带恢复时间；
- `not logged in` / `auth` → `auth`，`retryable=false`；
- 401/403 → `auth`；
- 429/5xx/网络 → `network`，`retryable=true`；
- 超时 → `timeout`，`retryable=true`；
- 其他非零退出 → `provider_error`。

**额度不足不能计为任务重试次数**，否则会无限消耗；应转为 `Blocked(provider_quota)`。

### 3.5 工作区与测试

Codex 自己可能在 workspace 内运行测试，但控制平面**必须再运行一次**验收命令。原因：

- 不信任模型自述；
- 验证测试在当前 worktree 真的可执行；
- 记录退出码、stdout、stderr、耗时；
- 检测是否修改了验收测试或未声明文件。

### 3.6 已知限制

- Codex CLI 版本是 alpha，参数可能变化；
- Windows 沙箱配置为 `elevated`（见用户 `~/.codex/config.toml`），实际隔离强度需单独验证；
- 当前额度耗尽，无法完成真实调用验收；
- Codex 会话/Usage 可能受共享账号限制，不适合作为生产唯一 Provider。

## 4. DeepSeek Adapter

### 4.1 认证

- 只从环境变量 `DEEPSEEK_API_KEY` 读取；V1 不落库、不写日志；
- 也支持 `DEEPSEEK_BASE_URL` 覆盖，默认 `https://api.deepseek.com`；
- 无 Key → `health.available=false`，Dashboard 显示 `Missing API key`，不发起请求；
- 不允许读取用户的 DSH 凭据文件或 Codex 凭据替代。

### 4.2 请求格式

OpenAI 兼容：

```http
POST https://api.deepseek.com/chat/completions
Authorization: Bearer <DEEPSEEK_API_KEY>
Content-Type: application/json
```

```json
{
  "model": "deepseek-chat",
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "user", "content": "..." }
  ],
  "temperature": 0.2,
  "stream": false
}
```

V1 适配器采用**严格 JSON 文件编辑协议**（不是 native tool calling）：

```json
{
  "summary": "实现了 greet",
  "files": [
    { "path": "src/greet.js", "content": "..." }
  ]
}
```

优点：无工具调用能力也可用；缺点：不是完全自主 Agent。

后续 V2 支持 tool calling：

- `read_file` / `write_file` / `run_tests` / `git_diff`；
- 工具执行仍由控制平面完成，不把 shell 交给模型；
- 仅允许声明文件写入。

### 4.3 上下文

- 按需读取文件（最多 N 个，单文件上限）；
- 不发送整个仓库；
- 修复轮只发送失败测试 + 相关文件 diff；
- 估算 token，达 80% 生成 handoff。

### 4.4 错误分类

| HTTP/错误 | 处理 |
| --- | --- |
| 401/403 | auth，Blocked |
| 402/余额不足 | quota，Blocked(provider_quota) |
| 429 | 限流，retryable，退避 |
| 5xx | retryable |
| JSON 解析失败 | 修复轮（附格式错误） |
| 超时 | retryable |

### 4.5 当前阻塞

没有 `DEEPSEEK_API_KEY`。不伪造调用；等用户配置 Key 后运行：

```powershell
$env:DEEPSEEK_API_KEY = "sk-..."
npm run demo -- --provider deepseek
```

（实际命令以 CLI 帮助为准。）

## 5. Scripted Provider（仅验收调度）

用途：在没有模型额度时验证真实文件编辑、真实测试、并行、恢复。

- 明确标记 `kind: "scripted"`；
- Dashboard 显示“Scripted · 非 AI”；
- 不消耗 API；
- 不参与“AI 能力”结论；
- 由任务 `payload.files` 指定写入内容；
- 写入仍经过 Tool Execution 权限边界；
- 测试由真实 Test Runner 执行。

它验证的是**系统链路**，不是模型能力。

## 6. Provider 选择与降级

```json
{
  "default": "codex",
  "allowFallback": false,
  "providers": {
    "codex": { "timeoutMs": 300000 },
    "deepseek": { "model": "deepseek-chat", "timeoutMs": 300000 }
  }
}
```

- 默认不自动 fallback（避免双重费用）；
- Provider 不可用 → 任务 `Blocked`，不启动；
- 用户手动切换后，新任务使用新 Provider；
- 同一任务不跨 Provider 重试，除非人工确认。

## 7. 成本与额度保护

- 每次调用前检查 `dailyBudgetUsd` / `maxCallsPerTask`；
- Codex 用量从 JSONL usage 字段（如提供）记录；否则记录调用次数和时长，并标注“未知 token”；
- DeepSeek 读取 `usage.prompt_tokens/completion_tokens`；
- 达到预算 → `Blocked(budget_exceeded)`；
- Dashboard 显示真实调用次数与已知 token，不显示虚构成本。

## 8. 安全

- 不把 API Key 写入 `data/state.json`、事件日志、Git；
- 子进程环境变量白名单，默认不继承所有环境；
- 日志脱敏 `Authorization`、`sk-...`；
- Codex 使用其自身凭据，不复制 auth.json；
- Provider 输出按不可信文本处理，不直接拼 shell 命令。
