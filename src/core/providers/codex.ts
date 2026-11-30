import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { runProcess } from '../exec';
import { modelRules } from '../model-rules';
import { Provider, ProviderHealth, ProviderResult, ProviderRunContext } from '../types';

export function listCodexModels(): Array<{ id: string; name: string }> {
  const exe = findExecutable();
  if (!exe) return [];
  try {
    const raw = execFileSync(exe, ['debug', 'models'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 8 * 1024 * 1024,
    });
    const parsed = JSON.parse(raw) as { models?: Array<{ slug?: string; display_name?: string; visibility?: string; supported_in_api?: boolean }> };
    return (parsed.models || [])
      .filter((model) => model.slug && model.visibility === 'list' && model.supported_in_api !== false)
      .map((model) => ({ id: String(model.slug), name: String(model.display_name || model.slug) }));
  } catch {
    return [];
  }
}

export function findExecutable(): string | null {
  const explicit = process.env.CODEX_EXE;
  if (explicit && fs.existsSync(explicit)) return explicit;

  const base = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'OpenAI', 'Codex', 'bin');
  if (!fs.existsSync(base)) return null;
  const candidates: string[] = [];
  for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(base, entry.name, 'codex.exe');
    if (fs.existsSync(candidate)) candidates.push(candidate);
  }
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return candidates[0] || null;
}

function parseJsonLines(text: string): unknown[] {
  const events: unknown[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      /* 保留原始日志，解析失败不阻断 */
    }
  }
  return events;
}

interface CodexEvent {
  type?: string;
  message?: string;
  thread_id?: string;
  error?: { message?: string };
}

export class CodexProvider implements Provider {
  readonly id = 'codex';
  readonly kind = 'codex' as const;
  private cachedHealth: { at: number; value: ProviderHealth } | null = null;

  constructor(private readonly timeoutMs = 300000, private readonly model?: string) {}

  async health(): Promise<ProviderHealth> {
    if (this.cachedHealth && Date.now() - this.cachedHealth.at < 60000) return this.cachedHealth.value;
    const exe = findExecutable();
    if (!exe) {
      return this.remember({
        id: this.id,
        kind: this.kind,
        available: false,
        authenticated: false,
        reason: '未找到 Codex CLI',
      });
    }
    try {
      const version = execFileSync(exe, ['--version'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 10000,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim();
      let login = '';
      let loginExit: number | null = null;
      try {
        const status = spawnSync(exe, ['login', 'status'], {
          encoding: 'utf8',
          windowsHide: true,
          timeout: 10000,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        login = `${status.stdout || ''}\n${status.stderr || ''}`.trim();
        loginExit = status.status;
      } catch {
        login = '';
      }
      const authenticated = loginExit === 0 && /^\s*logged in(?:\s|$)/im.test(login) && !/\bnot logged in\b/i.test(login);
      return this.remember({
        id: this.id,
        kind: this.kind,
        available: true,
        authenticated,
        version,
        reason: authenticated ? '已登录 ChatGPT' : 'Codex CLI 已安装但未登录',
      });
    } catch (error) {
      return this.remember({
        id: this.id,
        kind: this.kind,
        available: false,
        authenticated: false,
        reason: `Codex 检查失败: ${(error as Error).message}`,
      });
    }
  }

  private remember(value: ProviderHealth): ProviderHealth {
    this.cachedHealth = { at: Date.now(), value };
    return value;
  }

  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    const exe = findExecutable();
    if (!exe) {
      return { ok: false, summary: '未找到 Codex CLI', errorCode: 'config', retryable: false };
    }
    const health = await this.health();
    if (!health.authenticated) {
      return { ok: false, summary: health.reason || 'Codex 未登录', errorCode: 'auth', retryable: false };
    }

    const rawPath = path.join(ctx.artifactDir, 'codex-events.jsonl');
    fs.mkdirSync(ctx.artifactDir, { recursive: true });
    const prompt = [
      '你是软件工程 Worker Agent，只实现用户当前需求。除非用户明确要求，否则禁止创建开发控制台、管理面板或任务配置页。',,
      ...modelRules(ctx.task),
      ctx.handoffPrompt || '',
      `目标：${ctx.task.title}`,
      `用户原始冻结需求（最高优先级，不得改写或替换）：${ctx.task.requirement || ctx.task.description}`,
      ctx.task.description,
      '',
      `工作区：${ctx.workspacePath}`,
      `只允许修改以下文件：${ctx.task.fileClaims.join(', ')}`,
      `验收命令（由控制平面执行，不需要你声称通过）：${ctx.task.acceptance.display}`,
      '约束：不要修改验收测试；不要访问工作区之外；不要执行危险命令；完成后用一句话总结。',
      '控制平面会独立运行测试并检查真实文件差异，你的自述不能作为完成依据。',
    ].join('\n');

    ctx.log({ type: 'codex.started', message: '启动 Codex CLI', at: new Date().toISOString() });
    const result = await runProcess(
      {
        file: exe,
        args: ['exec', '--ephemeral', '--json', '--sandbox', 'workspace-write', ...(this.model ? ['-m', this.model] : []), '-C', ctx.workspacePath, prompt],
        display: this.model ? `codex exec -m ${this.model}` : 'codex exec',
      },
      {
        cwd: ctx.workspacePath,
        timeoutMs: this.timeoutMs,
        signal: ctx.signal,
        enforceAllowlist: false,
        maxOutputBytes: 4 * 1024 * 1024,
      },
    );

    fs.writeFileSync(rawPath, result.stdout, 'utf8');
    if (result.stderr) fs.writeFileSync(path.join(ctx.artifactDir, 'codex-stderr.log'), result.stderr, 'utf8');

    const parsed = parseJsonLines(result.stdout) as CodexEvent[];
    let sessionId: string | undefined;
    let failure: string | undefined;
    let quota = false;
    let auth = false;
    let usage: ProviderResult['usage'];

    for (const event of parsed) {
      if (event.type === 'thread.started' && event.thread_id) sessionId = event.thread_id;
      if (event.type === 'error' || event.type === 'turn.failed') {
        const message = event.message || event.error?.message || 'Codex 返回错误';
        failure = message;
        if (/usage limit|quota|credits/i.test(message)) quota = true;
        if (/auth|login|unauthorized|401|403/i.test(message)) auth = true;
      }
      const anyEvent = event as unknown as {
        usage?: { input_tokens?: number; output_tokens?: number };
        message?: string;
      };
      if (anyEvent.usage) {
        usage = {
          inputTokens: anyEvent.usage.input_tokens,
          outputTokens: anyEvent.usage.output_tokens,
          calls: 1,
        };
        ctx.reportUsage?.(usage);
      }
      ctx.log({
        type: `codex.${event.type || 'event'}`,
        message: event.message || event.error?.message,
        data: event,
        at: new Date().toISOString(),
      });
    }

    if (quota) {
      const retryMatch = failure?.match(/try again at ([^.\n]+)/i);
      return {
        ok: false,
        summary: failure || 'Codex 额度不足',
        errorCode: 'quota',
        retryable: false,
        blocked: true,
        sessionId,
        rawEventPath: rawPath,
        usage,
      };
    }
    if (auth) {
      return {
        ok: false,
        summary: failure || 'Codex 认证失败',
        errorCode: 'auth',
        retryable: false,
        blocked: true,
        sessionId,
        rawEventPath: rawPath,
      };
    }
    if (result.timedOut) {
      return {
        ok: false,
        summary: 'Codex 执行超时',
        errorCode: 'timeout',
        retryable: true,
        sessionId,
        rawEventPath: rawPath,
      };
    }
    if (result.exitCode !== 0 || failure) {
      return {
        ok: false,
        summary: failure || `Codex 退出码 ${result.exitCode}`,
        errorCode: 'provider_error',
        retryable: true,
        sessionId,
        rawEventPath: rawPath,
        usage,
      };
    }

    return {
      ok: true,
      summary: 'Codex 执行结束，等待控制平面验收',
      sessionId,
      rawEventPath: rawPath,
      usage,
    };
  }
}
