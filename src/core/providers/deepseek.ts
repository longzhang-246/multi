import fs from 'node:fs';
import path from 'node:path';
import { Provider, ProviderHealth, ProviderResult, ProviderRunContext } from '../types';
import { normalizeClaimPath } from '../security';
import { modelFor } from '../model-config';
import { modelRules } from '../model-rules';
import { clipCodeText, TOKEN_BUDGET } from '../token-budget';

type FetchLike = (input: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;

interface DeepSeekOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

interface DeepSeekResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; type?: string };
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1] : trimmed;
}

/**
 * DeepSeek OpenAI-compatible adapter.
 * V1 使用严格 JSON 文件编辑协议；不假设模型支持 native tool calling。
 */
export class DeepSeekProvider implements Provider {
  readonly id = 'deepseek';
  readonly kind = 'deepseek' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(options: DeepSeekOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.DEEPSEEK_API_KEY ?? '';
    this.baseUrl = (options.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, '');
    this.model = modelFor('deepseek', options.model ?? process.env.DEEPSEEK_MODEL);
    this.timeoutMs = options.timeoutMs ?? 300000;
    this.fetchImpl =
      options.fetchImpl ??
      ((input, init) => (globalThis.fetch as unknown as FetchLike)(input, init));
  }

  async health(): Promise<ProviderHealth> {
    if (!this.apiKey) {
      return {
        id: this.id,
        kind: this.kind,
        available: false,
        authenticated: false,
        reason: '未配置 DEEPSEEK_API_KEY',
      };
    }
    return {
      id: this.id,
      kind: this.kind,
      available: true,
      authenticated: true,
      reason: `已配置 Key（${this.model}）`,
    };
  }

  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    if (!this.apiKey) {
      return { ok: false, summary: '未配置 DEEPSEEK_API_KEY', errorCode: 'auth', retryable: false, blocked: true };
    }

    const fileContext: Array<{ path: string; content: string }> = [];
    for (const claim of ctx.task.fileClaims) {
      const normalized = normalizeClaimPath(claim);
      try {
        fileContext.push({ path: normalized, content: clipCodeText(await ctx.tools.readFile(normalized), TOKEN_BUDGET.fileChars) });
      } catch {
        fileContext.push({ path: normalized, content: '[文件尚不存在]' });
      }
    }

    const prompt = [
      '你是软件工程 Worker Agent，只实现用户当前需求。除非用户明确要求，否则禁止创建开发控制台、管理面板或任务配置页。',,
      ...modelRules(ctx.task),
      ctx.handoffPrompt || '',
      `目标：${ctx.task.title}`,
      `用户原始冻结需求（最高优先级，不得改写或替换）：${ctx.task.requirement || ctx.task.description}`,
      ctx.task.description,
      `只允许修改这些文件：${ctx.task.fileClaims.join(', ')}`,
      `验收命令（由控制平面执行）：${ctx.task.acceptance.display}`,
      '',
      '已有文件内容：',
      ...fileContext.map((file) => `--- ${file.path} ---\n${file.content}`),
      '',
      '只返回一个 JSON 对象，不要 Markdown 代码块：',
      '{"summary":"一句话说明","files":[{"path":"src/x.js","content":"完整文件内容"}]}',
      'path 必须在上面的允许列表中。不要修改测试文件。',
    ].join('\n');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort();
    ctx.signal.addEventListener('abort', onAbort, { once: true });

    try {
      ctx.log({ type: 'deepseek.request', message: `POST ${this.baseUrl}/chat/completions`, at: new Date().toISOString() });
      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: '你只输出严格 JSON，不输出解释。' },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
          response_format: { type: 'json_object' },
        }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      fs.mkdirSync(ctx.artifactDir, { recursive: true });
      fs.writeFileSync(path.join(ctx.artifactDir, 'deepseek-response.json'), rawText, 'utf8');

      if (!response.ok) {
        let message = `HTTP ${response.status} ${response.statusText}`;
        try {
          const parsed = JSON.parse(rawText) as DeepSeekResponse;
          if (parsed.error?.message) message = parsed.error.message;
        } catch {
          /* ignore */
        }
        const quota = response.status === 402 || /balance|quota|insufficient/i.test(message);
        const auth = response.status === 401 || response.status === 403;
        return {
          ok: false,
          summary: message,
          errorCode: quota ? 'quota' : auth ? 'auth' : response.status === 429 ? 'network' : 'provider_error',
          retryable: response.status === 429 || response.status >= 500,
          blocked: quota || auth,
        };
      }

      let parsed: DeepSeekResponse;
      try {
        parsed = JSON.parse(rawText) as DeepSeekResponse;
      } catch {
        return { ok: false, summary: 'DeepSeek 返回非 JSON 响应', errorCode: 'provider_error', retryable: true };
      }

      const content = parsed.choices?.[0]?.message?.content;
      if (!content) {
        return { ok: false, summary: 'DeepSeek 响应缺少 content', errorCode: 'provider_error', retryable: true };
      }
      ctx.reportUsage?.({
        inputTokens: parsed.usage?.prompt_tokens,
        outputTokens: parsed.usage?.completion_tokens,
        calls: 1,
      });

      let edit: { summary?: string; files?: Array<{ path?: string; content?: string }> };
      try {
        edit = JSON.parse(stripCodeFence(content)) as typeof edit;
      } catch {
        return { ok: false, summary: '模型输出不是合法 JSON 文件编辑协议', errorCode: 'provider_error', retryable: true };
      }
      if (!Array.isArray(edit.files) || !edit.files.length) {
        return { ok: false, summary: '模型没有返回任何文件修改', errorCode: 'provider_error', retryable: true };
      }

      for (const file of edit.files) {
        if (!file.path || typeof file.content !== 'string') {
          return { ok: false, summary: '文件修改项缺少 path/content', errorCode: 'provider_error', retryable: true };
        }
        const normalized = normalizeClaimPath(file.path);
        if (!ctx.task.fileClaims.map(normalizeClaimPath).includes(normalized)) {
          return {
            ok: false,
            summary: `模型试图修改未声明文件: ${normalized}`,
            errorCode: 'policy',
            retryable: false,
            blocked: true,
          };
        }
        await ctx.tools.writeFile(normalized, file.content);
        ctx.log({
          type: 'deepseek.file_written',
          message: normalized,
          at: new Date().toISOString(),
        });
      }

      return {
        ok: true,
        summary: edit.summary || 'DeepSeek 已写入文件，等待控制平面验收',
        usage: {
          inputTokens: parsed.usage?.prompt_tokens,
          outputTokens: parsed.usage?.completion_tokens,
          calls: 1,
        },
      };
    } catch (error) {
      const aborted = controller.signal.aborted;
      return {
        ok: false,
        summary: aborted ? 'DeepSeek 请求超时/取消' : `DeepSeek 请求失败: ${(error as Error).message}`,
        errorCode: aborted ? 'timeout' : 'network',
        retryable: true,
      };
    } finally {
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);
    }
  }
}
