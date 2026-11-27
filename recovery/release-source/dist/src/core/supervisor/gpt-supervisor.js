"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.GptSupervisor = exports.OpenAiGptProvider = exports.GptResponseError = exports.GptUnavailableError = void 0;
const model_config_1 = require("../model-config");
class GptUnavailableError extends Error {
    constructor(message) {
        super(message);
        this.name = 'GptUnavailableError';
    }
}
exports.GptUnavailableError = GptUnavailableError;
class GptResponseError extends Error {
    rawResponse;
    httpStatus;
    finishReason;
    refusal;
    classification;
    constructor(message, rawResponse, httpStatus, classification, finishReason, refusal) {
        super(message);
        this.name = 'GptResponseError';
        this.rawResponse = rawResponse;
        this.httpStatus = httpStatus;
        this.classification = classification;
        this.finishReason = finishReason;
        this.refusal = refusal;
    }
}
exports.GptResponseError = GptResponseError;
/**
 * GPT 总指挥 Provider。只能通过 OpenAI API Key 接入；
 * ChatGPT/Codex CLI 登录状态不能当作 GPT API 已接通。
 */
class OpenAiGptProvider {
    role = 'commander';
    apiKey;
    baseUrl;
    model;
    maxOutputTokens;
    tokenLimitParam;
    temperature;
    fetchImpl;
    timeoutMs;
    checked = null;
    constructor(options = {}) {
        this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY ?? process.env.GPT_API_KEY ?? '';
        this.baseUrl = (options.baseUrl ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
        this.model = (0, model_config_1.modelFor)('openai', options.model ?? process.env.OPENAI_MODEL);
        this.maxOutputTokens = Math.max(1, Math.min(/kimi[-_]?k3|\bk3\b/i.test(this.model) ? 32768 : 4096, options.maxOutputTokens ?? Number(process.env.OPENAI_MAX_OUTPUT_TOKENS || 256)));
        const configured = options.tokenLimitParam || process.env.OPENAI_TOKEN_LIMIT_PARAM;
        this.tokenLimitParam = configured === 'max_tokens' || configured === 'max_completion_tokens'
            ? configured
            : (/^(gpt-6|gpt-5|o\d)/i.test(this.model) ? 'max_completion_tokens' : 'max_tokens');
        const envTemperature = process.env.OPENAI_TEMPERATURE;
        this.temperature = options.temperature !== undefined
            ? options.temperature
            : envTemperature !== undefined
                ? Number(envTemperature)
                : /kimi[-_]?k3|\bk3\b/i.test(this.model)
                ? 1
                : (/^(gpt-6|gpt-5|o\d)/i.test(this.model) ? undefined : 0);
        this.fetchImpl = options.fetchImpl
            ?? ((input, init) => globalThis.fetch(input, init));
        this.timeoutMs = Math.max(1, options.timeoutMs ?? Number(process.env.OPENAI_TIMEOUT_MS || 60000));
    }
    health() {
        if (!this.apiKey) {
            return {
                available: false,
                authenticated: false,
                configured: false,
                reason: '未配置 OPENAI_API_KEY / GPT_API_KEY；GPT 总指挥 Blocked',
                model: this.model,
            };
        }
        return {
            available: true,
            authenticated: true,
            configured: true,
            reason: '已配置 GPT API Key',
            model: this.model,
        };
    }
    /** 真实 GET /models 检查；不消耗 chat token，不把 Key 存在当成可用。 */
    async checkConnection() {
        if (!this.apiKey)
            return this.health();
        if (this.checked && Date.now() - this.checked.at < 60000)
            return this.checked.value;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
            const response = await this.fetchImpl(`${this.baseUrl}/models`, {
                method: 'GET',
                headers: { authorization: `Bearer ${this.apiKey}` },
                signal: controller.signal,
            });
            const value = response.ok
                ? {
                    available: true,
                    authenticated: true,
                    configured: true,
                    reason: 'OpenAI /models 真实请求成功',
                    model: this.model,
                    checkedAt: new Date().toISOString(),
                }
                : {
                    available: false,
                    authenticated: false,
                    configured: true,
                    reason: `OpenAI /models HTTP ${response.status}`,
                    model: this.model,
                    checkedAt: new Date().toISOString(),
                };
            this.checked = { at: Date.now(), value };
            return value;
        }
        catch (error) {
            const value = {
                available: false,
                authenticated: false,
                configured: true,
                reason: `OpenAI 连接失败: ${error.message}`,
                model: this.model,
                checkedAt: new Date().toISOString(),
            };
            this.checked = { at: Date.now(), value };
            return value;
        }
        finally {
            clearTimeout(timer);
        }
    }
    async complete(system, user, signal) {
        return (await this.completeWithUsage(system, user, signal)).content;
    }
    async completeWithUsage(system, user, signal) {
        if (!this.apiKey)
            throw new GptUnavailableError('GPT API 未配置，不能模拟总指挥');
        let response;
        try {
            const requestSignal = signal
                ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)])
                : AbortSignal.timeout(this.timeoutMs);
            response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${this.apiKey}`,
                },
                body: JSON.stringify({
                    model: this.model,
                    messages: [
                        { role: 'system', content: system },
                        { role: 'user', content: user },
                    ],
                    temperature: this.temperature,
                    [this.tokenLimitParam]: this.maxOutputTokens,
                    ...(/kimi[-_]?k3|\bk3\b/i.test(this.model) ? { reasoning_effort: process.env.KIMI_REASONING_EFFORT || 'low' } : {}),
                    response_format: { type: 'json_object' },
                }),
                signal: requestSignal,
            });
        }
        catch (error) {
            if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
                throw new GptResponseError('GPT 请求超时', '', 0, 'timeout');
            }
            throw error;
        }
        const text = await response.text();
        if (!response.ok)
            throw new Error(`GPT HTTP ${response.status}: ${text.slice(0, 500)}`);
        let parsed;
        try {
            parsed = JSON.parse(text);
        }
        catch {
            throw new GptResponseError('GPT 响应不是 JSON', text, response.status, 'invalid_json');
        }
        const choice = parsed.choices?.[0];
        if (!choice) {
            throw new GptResponseError('GPT 响应没有 choices', text, response.status, 'no_choices');
        }
        const content = choice.message?.content || choice.message?.reasoning_content;
        if (choice.message?.refusal) {
            throw new GptResponseError(`GPT refusal: ${choice.message.refusal}`, text, response.status, 'refused', choice.finish_reason, choice.message.refusal);
        }
        if (!content) {
            throw new GptResponseError(`GPT 响应缺少 content (finish_reason=${choice.finish_reason || 'unknown'})`, text, response.status, choice.finish_reason === 'length' ? 'truncated' : 'empty_content', choice.finish_reason);
        }
        const usage = typeof parsed.usage?.prompt_tokens === 'number' || typeof parsed.usage?.completion_tokens === 'number'
            ? { inputTokens: parsed.usage?.prompt_tokens, outputTokens: parsed.usage?.completion_tokens }
            : undefined;
        return { content, usage, rawResponse: text, finishReason: choice.finish_reason };
    }
}
exports.OpenAiGptProvider = OpenAiGptProvider;
class GptSupervisor {
    provider;
    budget;
    role = 'commander';
    constructor(provider = new OpenAiGptProvider(), budget) {
        this.provider = provider;
        this.budget = budget;
    }
    status() {
        return {
            ...this.provider.health(),
            role: this.role,
            executorModels: ['deepseek', 'codex'],
        };
    }
    requireAvailable() {
        if (!this.provider.health().available) {
            throw new GptUnavailableError('GPT Supervisor 未配置，整个三方协作必须 Blocked');
        }
    }
    async plan(input) {
        this.requireAvailable();
        this.budget?.preflightCall({ provider: 'openai' });
        const result = await this.provider.completeWithUsage('你是唯一总指挥 GPT。只输出 JSON。', [
            `目标：${input.goal}`,
            `技术栈：${JSON.stringify(input.scan.languages)}`,
            '输出 {"summary":"","assignments":[{"taskKey":"","executor":"deepseek|codex","reason":""}],"reviewRequired":true,"maxRepairCycles":2}',
        ].join('\n'));
        this.record(result.usage, 'gpt-supervisor-plan');
        return JSON.parse(result.content);
    }
    async review(input) {
        this.requireAvailable();
        this.budget?.preflightCall({ provider: 'openai', taskId: input.task.id });
        const result = await this.provider.completeWithUsage('你是唯一总指挥 GPT，独立审核代码；只输出 JSON。', [
            `任务：${input.task.title}`,
            `测试通过：${input.testPassed}`,
            '输出 {"approved":true|false,"issues":["file:line: issue"]}',
            '--- DIFF ---',
            input.diff.slice(0, 120000),
        ].join('\n'));
        this.record(result.usage, 'gpt-supervisor-review');
        return JSON.parse(result.content);
    }
    record(usage, purpose) {
        this.budget?.record({
            provider: 'openai',
            model: this.provider.model,
            purpose,
            usage,
        });
    }
}
exports.GptSupervisor = GptSupervisor;
