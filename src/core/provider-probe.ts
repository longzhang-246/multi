import { ProviderKind } from './types';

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
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

const DEFAULT_BASE_URL: Record<ProviderProbeInput['kind'], string> = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
};

function endpointFor(baseUrl?: string, kind?: ProviderProbeInput['kind']): string {
  const fallback = kind ? DEFAULT_BASE_URL[kind] : 'https://api.openai.com/v1';
  const base = (baseUrl || fallback).trim().replace(/\/+$/, '');
  return /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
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
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Make one minimal, real chat-completions request with the saved Provider key.
 * This is deliberately not a `/models` check: a successful response must include
 * a generated completion choice before the Provider is marked verified.
 */
export async function probeProviderModel(input: ProviderProbeInput): Promise<ProviderProbeResult> {
  const endpoint = endpointFor(input.baseUrl, input.kind);
  const requestId = `probe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const started = Date.now();
  const tokenField = input.kind === 'openai' && /^(gpt-6|gpt-5|o\d)/i.test(input.model)
    ? 'max_completion_tokens'
    : 'max_tokens';
  const body = {
    model: input.model,
    messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
    stream: false,
    // 1 token is not enough for some reasoning models; 32 is still a tiny probe.\n    [tokenField]: 32,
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
        authorization: `Bearer ${input.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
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
    const payload = parsed as {
      choices?: Array<{ message?: { content?: unknown }; finish_reason?: unknown }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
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
    if (typeof choice?.message?.content !== 'string' && !choice?.finish_reason) {
      return {
        ok: false,
        endpoint,
        model: input.model,
        httpStatus: response.status,
        latencyMs: Date.now() - started,
        requestId,
        reason: '响应中没有有效生成内容',
      };
    }
    return {
      ok: true,
      endpoint,
      model: input.model,
      httpStatus: response.status,
      latencyMs: Date.now() - started,
      requestId,
      usage: {
        inputTokens: finite(payload?.usage?.prompt_tokens),
        outputTokens: finite(payload?.usage?.completion_tokens),
        totalTokens: finite(payload?.usage?.total_tokens),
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
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

/** Minimal OpenAI-compatible project-chat call using the saved credential. */
export async function chatWithProvider(input: ProviderProbeInput & {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxOutputTokens?: number;
}): Promise<ProviderChatResult> {
  const endpoint = endpointFor(input.baseUrl, input.kind);
  const requestId = `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const started = Date.now();
  const tokenField = input.kind === 'openai' && /^(gpt-6|gpt-5|o\d)/i.test(input.model)
    ? 'max_completion_tokens'
    : 'max_tokens';
  const body = {
    model: input.model,
    messages: input.messages,
    stream: false,
    [tokenField]: Math.max(64, Math.min(2048, input.maxOutputTokens || 512)),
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
    const content = parsed?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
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