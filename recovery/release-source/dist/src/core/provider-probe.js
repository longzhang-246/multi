"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROBE_OUTPUT_TOKEN_LIMIT = exports.PROBE_INPUT_TOKEN_BUDGET = void 0;
exports.probeEndpoint = probeEndpoint;
exports.probeProviderModel = probeProviderModel;
exports.chatWithProvider = chatWithProvider;
exports.PROBE_INPUT_TOKEN_BUDGET = 128;
exports.PROBE_OUTPUT_TOKEN_LIMIT = 32;
const DEFAULT_BASE_URL = {
    openai: 'https://api.openai.com/v1',
    deepseek: 'https://api.deepseek.com',
    qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    claude: 'https://api.anthropic.com/v1',
    doubao: 'https://ark.cn-beijing.volces.com/api/v3',
    custom: '',
};
function probeEndpoint(baseUrl, kind) {
    const fallback = kind ? DEFAULT_BASE_URL[kind] : 'https://api.openai.com/v1';
    const base = (baseUrl?.trim() || fallback).replace(/\/+$/, '');
    const suffix = kind === 'claude' ? '/messages' : '/chat/completions';
    let url;
    try {
        url = new URL(base);
    }
    catch {
        throw new Error('Provider API 地址无效，请填写 HTTPS 地址');
    }
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
        url.username || url.password || url.search || url.hash) {
        throw new Error('Provider API 地址无效，请填写 HTTPS 地址');
    }
    return base.endsWith(suffix) ? base : base + suffix;
}
function redact(value, key) {
    return key ? value.split(key).join('[REDACTED]') : value;
}
function errorMessage(body, fallback) {
    if (!body || typeof body !== 'object')
        return fallback;
    const candidate = body;
    if (typeof candidate.error?.message === 'string')
        return candidate.error.message;
    if (typeof candidate.message === 'string')
        return candidate.message;
    return fallback;
}
function finite(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
/**
 * Make one minimal, real chat-completions request with the saved Provider key.
 * This is deliberately not a `/models` check: a successful response must include
 * a generated completion choice before the Provider is marked verified.
 */
async function probeProviderModel(input) {
    const endpoint = probeEndpoint(input.baseUrl, input.kind);
    const requestId = `probe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const started = Date.now();
    const tokenField = input.kind === 'openai' && /^(gpt-6|gpt-5|o\d)/i.test(input.model)
        ? 'max_completion_tokens'
        : 'max_tokens';
    const tokenLimit = /kimi[-_]?k3|\bk3\b/i.test(input.model) ? 2048 : exports.PROBE_OUTPUT_TOKEN_LIMIT;
    const body = {
        model: input.model,
        messages: [{ role: 'user', content: 'Reply with the single word OK.' }],
        stream: false,
        [tokenField]: tokenLimit,
    };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 20000);
    const fetchImpl = input.fetchImpl
        ?? ((url, init) => globalThis.fetch(url, init));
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
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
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
            const message = parsed;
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
        const payload = parsed;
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
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
            ok: false,
            endpoint,
            model: input.model,
            latencyMs: Date.now() - started,
            requestId,
            reason: redact(message.includes('aborted') ? '请求超时' : message, input.apiKey).slice(0, 800),
        };
    }
    finally {
        clearTimeout(timeout);
    }
}
/** Minimal OpenAI-compatible project-chat call using the saved credential. */
async function chatWithProvider(input) {
    const endpoint = probeEndpoint(input.baseUrl, input.kind);
    const requestId = `chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const started = Date.now();
    const isKimiK3 = /kimi[-_]?k3|\bk3\b/i.test(input.model);
    const isReasoningModel = input.kind === 'openai' && /^(gpt-6|gpt-5|o\d)/i.test(input.model);
    const isDoubao = input.kind === 'doubao';
    const defaultOutputTokens = isKimiK3 ? 4096 : isReasoningModel ? 4096 : isDoubao ? 4096 : 512;
    const tokenField = input.kind === 'openai' && /^(gpt-6|gpt-5|o\d)/i.test(input.model)
        ? 'max_completion_tokens'
        : 'max_tokens';
    const body = {
        model: input.model,
        messages: input.messages,
        stream: input.omniVideo === true,
        [tokenField]: Math.max(64, Math.min(8192, input.maxOutputTokens || defaultOutputTokens)),
    };
    if (input.omniVideo === true) {
        body.modalities = ['text'];
        body.stream_options = { include_usage: true };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 60000);
    const fetchImpl = input.fetchImpl
        ?? ((url, init) => globalThis.fetch(url, init));
    try {
        const response = await fetchImpl(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${input.apiKey}` },
            body: JSON.stringify(body),
            signal: controller.signal,
        });
        const raw = await response.text();
        let parsed;
        try {
            if (input.omniVideo && response.ok && response.headers.get('content-type')?.includes('text/event-stream')) {
                let text = '';
                let usage;
                for (const line of raw.split(/\r?\n/)) {
                    if (!line.startsWith('data:')) continue;
                    const data = line.slice(5).trim();
                    if (!data || data === '[DONE]') continue;
                    const event = JSON.parse(data);
                    if (event.error) throw new Error(redact(errorMessage(event, '审片模型返回错误'), input.apiKey));
                    text += event.choices?.[0]?.delta?.content || '';
                    if (event.usage) usage = event.usage;
                }
                parsed = { choices: [{ message: { content: text } }], usage };
            } else {
                parsed = JSON.parse(raw);
            }
        }
        catch (error) {
            if (input.omniVideo && response.ok) throw error;
            parsed = undefined;
        }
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
            : typeof message?.reasoning_content === 'string' ? message.reasoning_content : '';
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
    }
    catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, endpoint, model: input.model, latencyMs: Date.now() - started, requestId,
            reason: redact(message.includes('aborted') ? '请求超时' : message, input.apiKey).slice(0, 800) };
    }
    finally {
        clearTimeout(timeout);
    }
}
