import fs from 'node:fs';
import path from 'node:path';
import { Provider, ProviderHealth, ProviderResult, ProviderRunContext } from '../types';
import { normalizeClaimPath } from '../security';
import { FileContentValidationError, validateTextFileEdit } from '../file-content-validator';
import { modelRules } from '../model-rules';
import { clipCodeText, TOKEN_BUDGET } from '../token-budget';

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

function parseJsonLoose(text: string): unknown {
  const trimmed = stripCodeFence(text);
  try { return JSON.parse(trimmed); } catch { /* tolerant pass */ }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
  throw new Error('No JSON object found');
}

export interface ClaudeOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/** Native Anthropic Messages adapter. Kept separate from the OpenAI-compatible adapter. */
export class ClaudeProvider implements Provider {
  readonly id = 'claude';
  readonly kind = 'claude' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly maxOutputTokens: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: ClaudeOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? '';
    this.baseUrl = (options.baseUrl ?? process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    this.model = options.model ?? process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-20250514';
    this.maxOutputTokens = Math.max(64, Math.min(8192, options.maxOutputTokens ?? 4096));
    this.timeoutMs = options.timeoutMs ?? 180000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async health(): Promise<ProviderHealth> {
    if (!this.apiKey) {
      return { id: this.id, kind: this.kind, available: false, authenticated: false, reason: '未配置 ANTHROPIC_API_KEY' };
    }
    return { id: this.id, kind: this.kind, available: true, authenticated: true, reason: `已配置 Claude Key (${this.model})` };
  }

  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    const health = await this.health();
    if (!health.available || !health.authenticated) {
      return { ok: false, summary: health.reason || 'Claude 不可用', errorCode: 'auth', retryable: false };
    }
    const files: Array<{ path: string; content: string }> = [];
    for (const claim of ctx.task.fileClaims) {
      const normalized = normalizeClaimPath(claim);
      try { files.push({ path: normalized, content: await ctx.tools.readFile(normalized) }); }
      catch { files.push({ path: normalized, content: '[文件尚不存在]' }); }
    }
    const prompt = [
      '你是 Multi-AI Studio 的 Developer Agent。只输出严格 JSON，不输出 Markdown。',
      ...modelRules(ctx.task),
      `目标：${ctx.task.title}`,
      ctx.task.description,
      ctx.handoffPrompt || '',
      '允许修改的文件：',
      ...ctx.task.fileClaims.map((claim) => `- ${normalizeClaimPath(claim)}`),
      '当前文件：',
      ...files.map((file) => `--- ${file.path} ---\n${file.content}`),
      '',
      '返回协议：',
      '{"summary":"一句话","files":[{"path":"src/x.js","content":"完整文件内容"}]}',
      'path 必须在允许列表中；不要修改测试文件。',
      'content 必须是完整、可运行的源码；禁止占位符、NUL 或空白内容。',
    ].join('\n');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const abort = () => controller.abort();
    ctx.signal.addEventListener('abort', abort, { once: true });
    try {
      ctx.log({ type: 'claude.request', message: `POST ${this.baseUrl}/messages`, at: new Date().toISOString() });
      const response = await this.fetchImpl(`${this.baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: this.maxOutputTokens,
          system: '你是严格 JSON 软件工程师，只输出 JSON。',
          messages: [{ role: 'user', content: prompt }],
        }),
        signal: controller.signal,
      });
      const raw = await response.text();
      if (!response.ok) {
        ctx.log({ type: 'claude.error', message: `HTTP ${response.status}`, at: new Date().toISOString() });
        return { ok: false, summary: `Claude HTTP ${response.status}: ${raw.slice(0, 500)}`, errorCode: response.status === 401 || response.status === 403 ? 'auth' : 'provider_error', retryable: response.status === 429 || response.status >= 500 };
      }
      let parsed: any;
      try { parsed = JSON.parse(raw); } catch { return { ok: false, summary: 'Claude 响应不是有效 JSON', errorCode: 'provider_error', retryable: true }; }
      const usage = parsed?.usage;
      const usageInput = {
        inputTokens: Number(usage?.input_tokens),
        outputTokens: Number(usage?.output_tokens),
        cachedInputTokens: Number(usage?.cache_read_input_tokens || 0) + Number(usage?.cache_creation_input_tokens || 0),
      };
      for (const [key, value] of Object.entries(usageInput)) {
        if (!Number.isFinite(value)) delete (usageInput as any)[key];
      }
      if (Object.keys(usageInput).length) ctx.reportUsage?.(usageInput);
      const text = Array.isArray(parsed?.content)
        ? parsed.content.filter((part: any) => part?.type === 'text').map((part: any) => String(part.text || '')).join('')
        : '';
      fs.writeFileSync(path.join(ctx.artifactDir, 'claude-response.json'), raw, 'utf8');
      let edit: { summary?: string; files?: Array<{ path?: string; content?: string }> };
      try { edit = parseJsonLoose(text) as typeof edit; }
      catch { return { ok: false, summary: 'Claude 输出不是合法 JSON 文件编辑协议', errorCode: 'provider_error', retryable: true }; }
      if (!Array.isArray(edit.files) || !edit.files.length) {
        return { ok: false, summary: 'Claude 没有返回文件修改', errorCode: 'provider_error', retryable: true };
      }
      for (const file of edit.files) {
        if (!file.path || typeof file.content !== 'string') {
          return { ok: false, summary: 'Claude 文件修改缺少 path/content', errorCode: 'provider_error', retryable: true };
        }
        const relative = normalizeClaimPath(file.path);
        try {
          validateTextFileEdit({
            path: relative, content: file.content, allowedPaths: ctx.task.fileClaims,
            existingContent: files.find((candidate) => normalizeClaimPath(candidate.path) === relative)?.content,
            existingExists: files.some((candidate) => normalizeClaimPath(candidate.path) === relative),
          });
        } catch (error) {
          return { ok: false, summary: error instanceof FileContentValidationError ? error.message : String(error), errorCode: 'file_validation', retryable: true };
        }
        await ctx.tools.writeFile(relative, file.content);
      }
      return { ok: true, summary: edit.summary || 'Claude 修改已提交', usage: usageInput };
    } catch (error) {
      return { ok: false, summary: controller.signal.aborted ? 'Claude 请求超时' : String(error), errorCode: controller.signal.aborted ? 'timeout' : 'network', retryable: true };
    } finally {
      clearTimeout(timeout);
      ctx.signal.removeEventListener('abort', abort);
    }
  }
}
