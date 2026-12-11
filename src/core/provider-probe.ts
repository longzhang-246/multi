import { ProviderKind } from './types';

export const PROBE_INPUT_TOKEN_BUDGET = 128;
export const PROBE_OUTPUT_TOKEN_LIMIT = 32;

export interface ProviderProbeInput {
  kind: Exclude<ProviderKind, 'codex' | 'scripted'>;
  apiKey: string;
  model: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: (input: string, init?: Record<string, unknown>) => Promise<{
    ok: boolean;
    status: number;
    text: () => Promise<string>;
  }>;
}

export interface ProviderProbeResult {
  ok: boolean;
  endpoint: string;
  model: string;
  httpStatus?: number;
  latencyMs: number;
  requestId: string;
  reason?: string;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number; cachedInputTokens?: number };
}

const DEFAULT_BASE_URL: Record<ProviderProbeInput['kind'], string> = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  claude: 'https://api.anthropic.com/v1',
  doubao: 'https://ark.cn-beijing.volces.com/api/v3',
  custom: '',
};

// 判断一段内容是不是模型的思考过程（不要直接展示给用户）
function looksLikeReasoning(value: string): boolean {
  const text = String(value || '').trim();
  if (!text) return true;
  if (/^(\d+[.、]|[-*])\s*(用户|BOSS|对方|我作为|首先|这里)/.test(text)) return true;
  if (/用户(刚才|说|要求|这条|的消息)/.test(text)) return true;
  if (/我(作为|需要|应该)(先|来|把|定调)/.test(text)) return true;
  return false;
}

export function probeEndpoint(baseUrl?: string, kind?: ProviderProbeInput['kind']): string {
  const fallback = kind ? DEFAULT_BASE_URL[kind] : 'https://api.openai.com/v1';
  const base = (baseUrl?.trim() || fallback).replace(/\/+$/, '');
  const suffix = kind === 'claude' ? '/messages' : '/chat/completions';
  let url: URL;
  try { url = new URL(base); } catch { throw new Error('Provider API 地址无效，请填写 HTTPS 地址'); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Provider API 地址无效，请填写 HTTPS 地址');
  }
  return base.endsWith(suffix) ? base : base + suffix;
}

function redact(value: string, key: string): string {
  return key ? value.split(key).join('[REDACTED]') : value;
}

function errorMessage(body: unknown, fallback: string): string {
  if (!body || typeof body !== 'object') return fallback;
  const candidate = body as { error?: { message?: unknown }; message?: unknown };
  if (typeof candidate.error?.message === 'string') return candidate.error.message;
  if (typeof candidate.message === 'string') return candidate.message;
  return fallback;
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/**
 * Make one minimal, real chat-completions request with the saved Provider key.
 * This is deliberately not a `/models` check: a successful response must include
 * a generated completion choice before the Provider is marked verified.
 */
export async function probeProviderModel(input: ProviderProbeInput): Promise<ProviderProbeResult> {
  const endpoint = probeEndpoint(input.baseUrl, input.kind);
  const requestId = `probe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const started = Date.now();
  const tokenField = input.kind === 'openai' && /^(gpt-6|gpt-5|o\d)/i.test(input.model)
    ? 'max_completion_tokens'
    : 'max_tokens';
  const tokenLimit = /kimi[-_]?k3|\bk3\b/i.test(input.model) ? 2048 : PROBE_OUTPUT_TOKEN_LIMIT;
  const body = {
    model: input.model,
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
    stream: false,
    [tokenField]: tokenLimit,
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 20000);
  const fetchImpl = input.fetchImpl
    ?? ((url, init) => globalThis.fetch(url, init as RequestInit) as unknown as Promise<{
      ok: boolean; status: number; text: () => Promise<string>;
    }>);
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(input.kind === 'claude'
          ? { 'x-api-key': input.apiKey, 'anthropic-version': '2023-06-01' }
          : { authorization: `Bearer ${input.apiKey}` }),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: 'error',
    });
    const raw = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = undefined;
    }
    const reason = errorMessage(parsed, response.ok ? '响应不是有效 JSON' : `HTTP ${response.status}`);
    if (!response.ok) {
      return {
        ok: false,
        endpoint,
        model: input.model,
        httpStatus: response.status,
        latencyMs: Date.now() - started,
        requestId,
        reason: redact(`HTTP ${response.status} · ${reason}`, input.apiKey).slice(0, 800),
      };
    }
    if (input.kind === 'claude' && parsed && typeof parsed === 'object') {
      const message = parsed as { content?: Array<{ type: string; text?: string }>; usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number } };
      const usage = message.usage;
      const text = Array.isArray(message.content) ? message.content.filter((part) => part.type === 'text').map((part) => part.text).join('') : '';
      parsed = {
        choices: [{ message: { content: text } }],
        usage: usage && {
          prompt_tokens: typeof usage.input_tokens === 'number'
            ? usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) : undefined,
          completion_tokens: usage.output_tokens,
          prompt_cache_hit_tokens: usage.cache_read_input_tokens,
        },
      };
    }
    const payload = parsed as {
      choices?: Array<{ message?: { content?: unknown; reasoning_content?: unknown }; finish_reason?: unknown }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; prompt_tokens_details?: { cached_tokens?: number }; prompt_cache_hit_tokens?: number };
      error?: unknown;
    } | undefined;
    const choices = payload?.choices;
    if (!Array.isArray(choices) || choices.length === 0) {
      return {
        ok: false,
        endpoint,
        model: input.model,
        httpStatus: response.status,
        latencyMs: Date.now() - started,
        requestId,
        reason: redact(payload?.error ? errorMessage(payload, '响应中没有 choices') : '响应中没有 choices', input.apiKey),
      };
    }
    const choice = choices[0];
    const generatedText = typeof choice?.message?.content === 'string' && choice.message.content.trim()
      ? choice.message.content
      : typeof choice?.message?.reasoning_content === 'string' ? choice.message.reasoning_content : '';
    const generated = Boolean(generatedText.trim());
    return {
      ok: generated,
      reason: generated ? undefined : '响应中没有有效生成内容',
      endpoint,
      model: input.model,
      httpStatus: response.status,
      latencyMs: Date.now() - started,
      requestId,
      usage: {
        inputTokens: finite(payload?.usage?.prompt_tokens),
        outputTokens: finite(payload?.usage?.completion_tokens),
        totalTokens: finite(payload?.usage?.total_tokens),
        cachedInputTokens: finite(payload?.usage?.prompt_tokens_details?.cached_tokens ?? payload?.usage?.prompt_cache_hit_tokens),
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      endpoint,
      model: input.model,
      latencyMs: Date.now() - started,
      requestId,
      reason: redact(message.includes('aborted') ? '请求超时' : message, input.apiKey).slice(0, 800),
    };
  } finally {
    clearTimeout(timeout);
  }
}
export interface ProviderChatResult {
  ok: boolean;
  content?: string;
  endpoint: string;
  model: string;
  httpStatus?: number;
  latencyMs: number;
  requestId: string;
  reason?: string;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number; cachedInputTokens?: number };
}

/** Minimal OpenAI-compatible project-chat call using the saved credential. */
export async function chatWithProviderStream(
  input: ProviderProbeInput & {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    maxOutputTokens?: number;
    onDelta?: (text: string, full: string) => void;
  },
): Promise<ProviderChatResult> {
  const endpoint = probeEndpoint(input.baseUrl, input.kind);
  const requestId = 'chat_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const started = Date.now();
  const tokenField = input.kind === 'openai' && /^(gpt-6|gpt-5|o\d)/i.test(input.model) ? 'max_completion_tokens' : 'max_tokens';
  const body: Record<string, unknown> = {
    model: input.model,
    messages: input.messages,
    stream: true,
    [tokenField]: Math.max(64, Math.min(16384, input.maxOutputTokens || 512)),
  };
  if (input.kind === 'doubao') body.thinking = { type: 'disabled' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + input.apiKey },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      const raw = await response.text().catch(() => '');
      return { ok: false, endpoint, model: input.model, httpStatus: response.status, latencyMs: Date.now() - started, requestId, reason: redact(raw.slice(0, 300), input.apiKey) };
    }
    const reader = (response.body as any).getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload);
          const delta = parsed?.choices?.[0]?.delta?.content
            || parsed?.choices?.[0]?.message?.content
            || parsed?.delta?.text
            || '';
          if (typeof delta === 'string' && delta) {
            full += delta;
            if (input.onDelta) input.onDelta(delta, full);
          }
        } catch { /* 跳过不完整分片 */ }
      }
    }
    if (!full.trim()) return { ok: false, endpoint, model: input.model, httpStatus: response.status, latencyMs: Date.now() - started, requestId, reason: '流式响应没有内容' };
    return { ok: true, content: redact(full, input.apiKey), endpoint, model: input.model, httpStatus: response.status, latencyMs: Date.now() - started, requestId, usage: {} };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, endpoint, model: input.model, latencyMs: Date.now() - started, requestId, reason: redact(message, input.apiKey).slice(0, 300) };
  } finally {
    clearTimeout(timeout);
  }
}

export async function chatWithProvider(input: ProviderProbeInput & {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxOutputTokens?: number;
  deepSeekJson?: boolean;
}): Promise<ProviderChatResult> {
  const endpoint = probeEndpoint(input.baseUrl, input.kind);
  const requestId = `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const started = Date.now();
  const isKimiK3 = /kimi[-_]?k3|\bk3\b/i.test(input.model);
  const tokenField = input.kind === 'openai' && /^(gpt-6|gpt-5|o\d)/i.test(input.model)
    ? 'max_completion_tokens'
    : 'max_tokens';
  const body = {
    model: input.model,
    messages: input.messages,
    stream: false,
    ...(input.kind === 'deepseek' && input.deepSeekJson ? { thinking: { type: 'disabled' }, response_format: { type: 'json_object' } } : {}),
    ...(input.kind === 'doubao' ? { thinking: { type: 'disabled' } } : {}),
    // Kimi K 系列关闭思考可显著提速（kimiThinkingOff）
    ...(input.kind === 'custom' && /kimi[-_]?(k\d|latest|thinking)/i.test(input.model) ? { thinking: { type: 'disabled' } } : {}),
    [tokenField]: Math.max(64, Math.min(16384, input.maxOutputTokens || (isKimiK3 ? 4096 : 2048))),
  };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 60000);
  const fetchImpl = input.fetchImpl
    ?? ((url, init) => globalThis.fetch(url, init as RequestInit) as unknown as Promise<{ ok: boolean; status: number; text: () => Promise<string> }>);
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${input.apiKey}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await response.text();
    let parsed: any;
    try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
    if (!response.ok) {
      return {
        ok: false, endpoint, model: input.model, httpStatus: response.status,
        latencyMs: Date.now() - started, requestId,
        reason: redact(`HTTP ${response.status} · ${errorMessage(parsed, `HTTP ${response.status}`)}`, input.apiKey).slice(0, 800),
      };
    }
    const message = parsed?.choices?.[0]?.message;
    const content = typeof message?.content === 'string' && message.content.trim()
      ? message.content
      : (typeof message?.reasoning_content === 'string' && !looksLikeReasoning(message.reasoning_content)) ? message.reasoning_content : '';
    if (typeof content !== 'string' || !content.trim()) {
      // EMPTY_CONTENT_RETRY：豆包等模型长上下文时只回思考内容，去掉历史重试一次
      const lastUser = [...input.messages].reverse().find((item) => item.role === 'user');
      if (lastUser) {
        try {
          const retryRes = await fetchImpl(endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(input.kind === 'claude'
                ? { 'x-api-key': input.apiKey, 'anthropic-version': '2023-06-01' }
                : { authorization: 'Bearer ' + input.apiKey }),
            },
            body: JSON.stringify({ ...body, messages: [{ role: 'user', content: lastUser.content }] }),
          });
          const retryText = await retryRes.text();
          const retryParsed = JSON.parse(retryText);
          const retryMessage = retryParsed?.choices?.[0]?.message;
          const retryContent = typeof retryMessage?.content === 'string' && retryMessage.content.trim()
            ? retryMessage.content
            : (typeof retryMessage?.reasoning_content === 'string' && !looksLikeReasoning(retryMessage.reasoning_content)) ? retryMessage.reasoning_content : '';
          if (retryContent && retryContent.trim()) {
            return {
              ok: true, content: redact(retryContent, input.apiKey), endpoint, model: input.model,
              httpStatus: retryRes.status, latencyMs: Date.now() - started, requestId,
              usage: {
                inputTokens: finite(retryParsed?.usage?.prompt_tokens),
                outputTokens: finite(retryParsed?.usage?.completion_tokens),
                totalTokens: finite(retryParsed?.usage?.total_tokens),
                cachedInputTokens: finite(retryParsed?.usage?.prompt_tokens_details?.cached_tokens),
              },
            };
          }
        } catch { /* 重试失败按原错误返回 */ }
      }
      return { ok: false, endpoint, model: input.model, httpStatus: response.status, latencyMs: Date.now() - started,
        requestId, reason: '模型响应没有有效内容' };
    }
    return {
      ok: true, content: redact(content, input.apiKey), endpoint, model: input.model, httpStatus: response.status,
      latencyMs: Date.now() - started, requestId,
      usage: {
        inputTokens: finite(parsed?.usage?.prompt_tokens),
        outputTokens: finite(parsed?.usage?.completion_tokens),
        totalTokens: finite(parsed?.usage?.total_tokens),
        cachedInputTokens: finite(parsed?.usage?.prompt_tokens_details?.cached_tokens ?? parsed?.usage?.prompt_cache_hit_tokens),
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, endpoint, model: input.model, latencyMs: Date.now() - started, requestId,
      reason: redact(message.includes('aborted') ? '请求超时' : message, input.apiKey).slice(0, 800) };
  } finally {
    clearTimeout(timeout);
  }
}