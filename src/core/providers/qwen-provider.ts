import fs from 'node:fs';
import path from 'node:path';
import { Provider, ProviderHealth, ProviderResult, ProviderRunContext } from '../types';
import { normalizeClaimPath } from '../security';

type FetchLike = (input: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  statusText: string;
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;

export interface QwenOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

export interface QwenChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
}

export interface QwenChatResult {
  content: string;
  toolCalls?: unknown[];
  usage?: { inputTokens?: number; outputTokens?: number; calls?: number };
}

interface QwenResponse {
  choices?: Array<{ message?: { content?: string; tool_calls?: unknown[] } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; type?: string };
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1] : trimmed;
}

/**
 * 阿里云百炼 Qwen（OpenAI Compatible）Provider。
 * 任务执行沿用现有 JSON 文件编辑协议，所有真实调用通过 ProviderRunContext 上报 usage。
 */
export class QwenProvider implements Provider {
  readonly id = 'qwen';
  readonly kind = 'qwen' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  readonly model: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: FetchLike;

  constructor(options: QwenOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.DASHSCOPE_API_KEY ?? '';
    this.baseUrl = (options.baseUrl ?? process.env.QWEN_BASE_URL ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');
    this.model = options.model ?? process.env.QWEN_MODEL ?? 'qwen-max';
    this.timeoutMs = options.timeoutMs ?? 300000;
    this.fetchImpl = options.fetchImpl
      ?? ((input, init) => (globalThis.fetch as unknown as FetchLike)(input, init));
  }

  async health(): Promise<ProviderHealth> {
    if (!this.apiKey) {
      return {
        id: this.id,
        kind: this.kind,
        available: false,
        authenticated: false,
        reason: '未配置 DASHSCOPE_API_KEY',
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

  /** 供 Commander/Supervisor 使用的 OpenAI Compatible 对话调用。 */
  async chat(
    messages: QwenChatMessage[],
    options: {
      signal?: AbortSignal;
      json?: boolean;
      tools?: unknown[];
      stream?: boolean;
      onDelta?: (delta: string) => void;
    } = {},
  ): Promise<QwenChatResult> {
    if (!this.apiKey) {
      throw new Error('Qwen API 未配置 DASHSCOPE_API_KEY');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          temperature: 0,
          ...(options.json ? { response_format: { type: 'json_object' } } : {}),
          ...(options.tools?.length ? { tools: options.tools } : {}),
          ...(options.stream ? { stream: true } : {}),
        }),
        signal: controller.signal,
      });
      const raw = await response.text();
      if (!response.ok) {
        let message = `HTTP ${response.status} ${response.statusText}`;
        try {
          const parsed = JSON.parse(raw) as QwenResponse;
          if (parsed.error?.message) message = parsed.error.message;
        } catch { /* ignore */ }
        const error = new Error(message) as Error & { status?: number; errorCode?: string; retryable?: boolean };
        error.status = response.status;
        error.errorCode = response.status === 401 || response.status === 403 ? 'auth'
          : response.status === 402 || /quota|balance|insufficient/i.test(message) ? 'quota'
            : response.status === 429 ? 'rate_limit' : 'provider_error';
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
      }
      if (options.stream) {
        // OpenAI-compatible SSE; caller receives deltas and a final concatenated content.
        let content = '';
        let usage: QwenChatResult['usage'];
        for (const line of raw.split('\n')) {
          if (!line.startsWith('data: ')) continue;
          const data = line.slice(6).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const chunk = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string } }>;
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            const delta = chunk.choices?.[0]?.delta?.content || '';
            if (delta) { content += delta; options.onDelta?.(delta); }
            if (chunk.usage) usage = { inputTokens: chunk.usage.prompt_tokens, outputTokens: chunk.usage.completion_tokens, calls: 1 };
          } catch { /* ignore malformed keepalive */ }
        }
        return { content, usage };
      }
      let parsed: QwenResponse;
      try {
        parsed = JSON.parse(raw) as QwenResponse;
      } catch {
        throw new Error('Qwen 返回非 JSON 响应');
      }
      const content = parsed.choices?.[0]?.message?.content;
      if (!content) throw new Error('Qwen 响应缺少 content');
      return {
        content,
        toolCalls: parsed.choices?.[0]?.message?.tool_calls,
        usage: {
          inputTokens: parsed.usage?.prompt_tokens,
          outputTokens: parsed.usage?.completion_tokens,
          calls: 1,
        },
      };
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    }
  }

  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    if (!this.apiKey) {
      return { ok: false, summary: '未配置 DASHSCOPE_API_KEY', errorCode: 'auth', retryable: false, blocked: true };
    }
    const fileContext: Array<{ path: string; content: string }> = [];
    for (const claim of ctx.task.fileClaims) {
      const normalized = normalizeClaimPath(claim);
      try {
        fileContext.push({ path: normalized, content: await ctx.tools.readFile(normalized) });
      } catch {
        fileContext.push({ path: normalized, content: '[文件尚不存在]' });
      }
    }
    const prompt = [
      '你是 Multi-AI Dev Console 的 Worker Agent（Qwen）。',
      `目标：${ctx.task.title}`,
      ctx.task.description,
      `只允许修改这些文件：${ctx.task.fileClaims.join(', ')}`,
      `验收命令（由控制平面执行）：${ctx.task.acceptance.display}`,
      ctx.handoffPrompt || '',      '',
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
      ctx.log({ type: 'qwen.request', message: `POST ${this.baseUrl}/chat/completions`, at: new Date().toISOString() });
      const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: '你是严格 JSON 代码编辑 Agent，只输出 JSON。' },
            { role: 'user', content: prompt },
          ],
          temperature: 0.2,
          response_format: { type: 'json_object' },
        }),
        signal: controller.signal,
      });
      const rawText = await response.text();
      fs.mkdirSync(ctx.artifactDir, { recursive: true });
      fs.writeFileSync(path.join(ctx.artifactDir, 'qwen-response.json'), rawText, 'utf8');
      if (!response.ok) {
        let message = `HTTP ${response.status} ${response.statusText}`;
        try {
          const parsed = JSON.parse(rawText) as QwenResponse;
          if (parsed.error?.message) message = parsed.error.message;
        } catch { /* ignore */ }
        const quota = response.status === 402 || /quota|balance|insufficient/i.test(message);
        const auth = response.status === 401 || response.status === 403;
        return {
          ok: false,
          summary: message,
          errorCode: quota ? 'quota' : auth ? 'auth' : response.status === 429 ? 'network' : 'provider_error',
          retryable: response.status === 429 || response.status >= 500,
          blocked: quota || auth,
        };
      }
      let parsed: QwenResponse;
      try {
        parsed = JSON.parse(rawText) as QwenResponse;
      } catch {
        return { ok: false, summary: 'Qwen 返回非 JSON 响应', errorCode: 'provider_error', retryable: true };
      }
      const content = parsed.choices?.[0]?.message?.content;
      if (!content) return { ok: false, summary: 'Qwen 响应缺少 content', errorCode: 'provider_error', retryable: true };
      const usage = {
        inputTokens: parsed.usage?.prompt_tokens,
        outputTokens: parsed.usage?.completion_tokens,
        calls: 1,
      };
      ctx.reportUsage?.(usage);
      let edit: { summary?: string; files?: Array<{ path?: string; content?: string }> };
      try {
        edit = JSON.parse(stripCodeFence(content)) as typeof edit;
      } catch {
        return { ok: false, summary: '模型输出不是合法 JSON 文件编辑协议', errorCode: 'provider_error', retryable: true };
      }
      if (!Array.isArray(edit.files) || !edit.files.length) {
        return { ok: false, summary: '模型没有返回任何文件修改', errorCode: 'provider_error', retryable: true, usage };
      }
      for (const file of edit.files) {
        if (!file.path || typeof file.content !== 'string') {
          return { ok: false, summary: '文件修改项缺少 path/content', errorCode: 'provider_error', retryable: true, usage };
        }
        const normalized = normalizeClaimPath(file.path);
        if (!ctx.task.fileClaims.map(normalizeClaimPath).includes(normalized)) {
          return {
            ok: false,
            summary: `模型试图修改未声明文件: ${normalized}`,
            errorCode: 'policy',
            retryable: false,
            blocked: true,
            usage,
          };
        }
        await ctx.tools.writeFile(normalized, file.content);
        ctx.log({ type: 'qwen.file_written', message: normalized, at: new Date().toISOString() });
      }
      return {
        ok: true,
        summary: edit.summary || 'Qwen 已写入文件，等待控制平面验收',
        usage,
      };
    } catch (error) {
      const aborted = controller.signal.aborted;
      return {
        ok: false,
        summary: aborted ? 'Qwen 请求超时/取消' : `Qwen 请求失败: ${(error as Error).message}`,
        errorCode: aborted ? 'timeout' : 'network',
        retryable: true,
      };
    } finally {
      clearTimeout(timer);
      ctx.signal.removeEventListener('abort', onAbort);
    }
  }
}
