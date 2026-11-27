"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.QwenProvider = void 0;
const { isBuiltin } = require('node:module');
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const security_1 = require("../security");
const model_rules_1 = require("../model-rules");
const token_budget_1 = require("../token-budget");
const tool_actions_1 = require("../tool-actions");
function qwenUsage(usage) {
    const cachedInputTokens = usage?.prompt_tokens_details?.cached_tokens;
    return {
        inputTokens: usage?.prompt_tokens,
        outputTokens: usage?.completion_tokens,
        ...(cachedInputTokens === undefined ? {} : { cachedInputTokens }),
        calls: 1,
    };
}
const WRITE_FILES_TOOL = {
    type: 'function',
    function: {
        name: 'write_files',
        description: 'Write complete file contents for a coding task. All content must be valid source code.',
        parameters: {
            type: 'object',
            properties: {
                summary: { type: 'string' },
                files: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            path: { type: 'string' },
                            content: { type: 'string' },
                        },
                        required: ['path', 'content'],
                    },
                },
            },
            required: ['summary', 'files'],
        },
    },
};
function validateJavaScript(content, file) {
    if (!/\.(js|cjs|mjs)$/i.test(file))
        return;
    try {
        // Syntax-only validation; does not execute user/model code.
        new Function(content);
    }
    catch (error) {
        throw new Error(`生成的 JavaScript 语法无效 (${file}): ${error.message}`);
    }
}
function stripCodeFence(text) {
    const trimmed = text.trim();
    const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
    return match ? match[1] : trimmed;
}
/** 仅修复 JSON 字符串内部未转义的控制字符，不改变代码内容。 */
function parseJsonTolerant(text) {
    try {
        return JSON.parse(text);
    }
    catch {
        let output = '';
        let inString = false;
        let escaped = false;
        for (const char of text) {
            if (escaped) {
                output += char;
                escaped = false;
                continue;
            }
            if (char === '\\') {
                output += char;
                escaped = true;
                continue;
            }
            if (char === '"') {
                inString = !inString;
                output += char;
                continue;
            }
            if (inString && char === '\n') {
                output += '\\n';
                continue;
            }
            if (inString && char === '\r') {
                output += '\\r';
                continue;
            }
            if (inString && char === '\t') {
                output += '\\t';
                continue;
            }
            output += char;
        }
        return JSON.parse(output);
    }
}
/**
 * 阿里云百炼 Qwen（OpenAI Compatible）Provider。
 * 任务执行沿用现有 JSON 文件编辑协议，所有真实调用通过 ProviderRunContext 上报 usage。
 */
class QwenProvider {
    id = 'qwen';
    kind = 'qwen';
    apiKey;
    baseUrl;
    model;
    timeoutMs;
    fetchImpl;
    constructor(options = {}) {
        this.apiKey = options.apiKey ?? process.env.DASHSCOPE_API_KEY ?? '';
        this.baseUrl = (options.baseUrl?.trim() || process.env.QWEN_BASE_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/+$/, '');
        this.model = options.model ?? process.env.QWEN_MODEL ?? 'qwen-max';
        this.timeoutMs = options.timeoutMs ?? 300000;
        this.fetchImpl = options.fetchImpl
            ?? ((input, init) => globalThis.fetch(input, init));
    }
    async health() {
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
    async chat(messages, options = {}) {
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
                    const parsed = JSON.parse(raw);
                    if (parsed.error?.message)
                        message = parsed.error.message;
                }
                catch { /* ignore */ }
                const error = new Error(message);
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
                let usage;
                for (const line of raw.split('\n')) {
                    if (!line.startsWith('data: '))
                        continue;
                    const data = line.slice(6).trim();
                    if (!data || data === '[DONE]')
                        continue;
                    try {
                        const chunk = JSON.parse(data);
                        const delta = chunk.choices?.[0]?.delta?.content || '';
                        if (delta) {
                            content += delta;
                            options.onDelta?.(delta);
                        }
                        if (chunk.usage)
                            usage = qwenUsage(chunk.usage);
                    }
                    catch { /* ignore malformed keepalive */ }
                }
                return { content, usage };
            }
            let parsed;
            try {
                parsed = JSON.parse(raw);
            }
            catch {
                throw new Error('Qwen 返回非 JSON 响应');
            }
            const content = parsed.choices?.[0]?.message?.content;
            if (!content)
                throw new Error('Qwen 响应缺少 content');
            return {
                content,
                toolCalls: parsed.choices?.[0]?.message?.tool_calls,
                usage: qwenUsage(parsed.usage),
            };
        }
        finally {
            clearTimeout(timer);
            options.signal?.removeEventListener('abort', onAbort);
        }
    }
    async run(ctx) {
        if (!this.apiKey) {
            return { ok: false, summary: '未配置 DASHSCOPE_API_KEY', errorCode: 'auth', retryable: false, blocked: true };
        }
        const fileContext = [];
        const references = [...new Set([...(ctx.task.dependencyReferenceFiles || []), ...(ctx.task.acceptance.referenceFiles || [])])];
        const requiresEvidence = Boolean(ctx.task.acceptance.requiredCases?.length);
        const jsonOnly = requiresEvidence || /不(?:是合法|合法的) JSON|文件编辑协议/.test(ctx.task.lastError || '');
        for (const claim of new Set([...ctx.task.fileClaims, ...references])) {
            const normalized = (0, security_1.normalizeClaimPath)(claim);
            try {
                fileContext.push({ path: normalized, content: (0, token_budget_1.clipCodeText)(await ctx.tools.readFile(normalized), token_budget_1.TOKEN_BUDGET.fileChars) });
            }
            catch {
                fileContext.push({ path: normalized, content: '[文件尚不存在]' });
            }
        }
        const prompt = [
            '你是 Multi-AI Dev Console 的 Worker Agent（Qwen）。',
            ...(0, model_rules_1.modelRules)(ctx.task),
            `目标：${ctx.task.title}`,
            ctx.task.description,
            jsonOnly && ctx.task.lastError ? '上一轮没有通过，请修正：' + ctx.task.lastError : '',
            references.length ? '仅供阅读的前置成果：' + references.join(', ') : '',
            requiresEvidence ? '验收测试只用 Node 内置模块，禁止使用第三方依赖。' : '',
            ctx.task.fileClaims.some((file) => /\.cjs$/i.test(file)) ? '.cjs 文件必须使用 CommonJS require。' : '',
            `只允许修改这些文件：${ctx.task.fileClaims.join(', ')}`,
            `验收命令（由控制平面执行）：${ctx.task.acceptance.display}`,
            ctx.handoffPrompt || '', '',
            '已有文件内容：',
            ...fileContext.map((file) => `--- ${file.path} ---\n${file.content}`),
            '',
            jsonOnly ? '只返回 JSON 对象，文件内容必须是完整、可执行的源码。' : '只返回 JSON 或调用 write_files 工具。优先调用 write_files，所有文件内容必须是完整、可执行的源码。',
            'content 中换行必须使用真实换行或标准 JSON 转义，不允许使用 ">" 分隔符或 HTML 实体。',
            '{"summary":"一句话说明","files":[{"path":"src/x.js","content":"完整文件内容"}],"commands":["npm test"],"pptx":[{"output":"deliver/x.pptx","title":"标题","slides":[{"title":"页标题","bullets":["要点1","要点2"]}]}],"docx":[{"output":"deliver/x.docx","title":"标题","blocks":[{"type":"heading","text":"一级标题"},{"type":"paragraph","text":"正文"}]}],"xlsx":[{"output":"deliver/x.xlsx","sheets":[{"name":"Sheet1","rows":[["列1","列2"],["值1","值2"]]}]}]}',
            ctx.task.acceptance.allowTestEdits === true ? '本任务只允许新建声明范围内的独立测试；禁止改动现有程序与验收测试。' : 'path 必须在上面的允许列表中。不要修改测试文件。',
            'commands 只会在任务有 terminal 权限时按顺序执行，失败会使任务失败。',
            '如果任务要求运行测试、构建或命令，commands 必须提供真实命令；只写文件不跑命令会被验收判为未完成。',
            'pptx 输出路径必须在允许列表中；由 Multi 用 python-pptx 生成真实文件，不要输出二进制。',
            'docx 示例：{"output":"deliver/x.docx","title":"标题","blocks":[{"type":"heading","text":"标题"},{"type":"paragraph","text":"正文"}]}。',
            'xlsx 示例：{"output":"deliver/x.xlsx","sheets":[{"name":"Sheet1","rows":[["项目","值"],["A",1]]}]}。',
            'images 示例：{"output":"deliver/chart.png","kind":"chart","chartType":"bar","title":"标题","labels":["A","B"],"series":[{"name":"系列","values":[1,2]}]}；示意图用 kind:"diagram" + shapes。输出路径必须在允许列表。',
            '交付物任务不能只给摘要/大纲/计划；PPT 至少 8 页、每页 4-6 个信息块、每块 40-80 字，并解释价值和影响；必须返回完整动作并真实生成文件。',
            'dreamina 示例：{"kind":"image","prompt":"一只橘猫插画","output":"media/cat.jpg","ratio":"1:1","resolution":"2K","count":1,"maxCredits":10}；视频用 kind:"video"、duration:4、resolution:"480p"。调用本机即梦画布 CLI，会消耗积分；输出路径必须在允许列表。',
            'dreamina 调用前必须由大脑审核提示词，并在动作中带 promptReview:{"approved":true,"reviewer":"大脑名称","reason":"审核理由"}；没有审核会被 Multi 拒绝。不要擅自增加数量、时长或分辨率；先报价，超过 maxCredits 不生成、不扣分。',
            'doubaoImage 示例：{"prompt":"一只橘猫插画","output":"media/cat.png","size":"1K","model":"doubao-seedream-5-5-261028"}；需要豆包账号已激活 Seedream 图片模型，否则会报未激活；图片优先即梦，豆包图片作为可选。',
            'arkcliGen 示例：{"kind":"image","prompt":"一只橘猫插画","output":"media/cat.png","size":"1K","promptReview":{"approved":true,"reviewer":"GPT 大脑","reason":"审核理由"}}；kind 可为 image/video/audio；使用本机 ArkCLI 与方舟 Endpoint，消耗方舟按量费用；视频需先有视频 Endpoint；必须先由大脑审核提示词。',
            'mcp 示例：{"mcp":[{"server":"ppt-skill-bridge","tool":"generate_ppt","arguments":{"topic":"主题","outline":[{"title":"页标题","bullets":["要点1","要点2"]}],"output_path":"deliver/x.pptx"}}]}；也可用 server:"arkcli" + tool:"ark_media_status" 或 "ark_generate_media"。MCP 工具与本地动作一样受 file.write、文件声明和白名单限制；不要调用未授权 server/tool。',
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
                        { role: 'system', content: jsonOnly ? '只返回合法 JSON 对象。files 每项包含 path 和完整源码 content。' : '你是严格 JSON 代码编辑 Agent。优先调用 write_files 工具，只输出完整文件内容。' },
                        { role: 'user', content: prompt },
                    ],
                    temperature: 0,
                    ...(jsonOnly ? { response_format: { type: 'json_object' } } : { tools: [WRITE_FILES_TOOL], tool_choice: 'auto' }),
                }),
                signal: controller.signal,
            });
            const rawText = await response.text();
            node_fs_1.default.mkdirSync(ctx.artifactDir, { recursive: true });
            node_fs_1.default.writeFileSync(node_path_1.default.join(ctx.artifactDir, 'qwen-response.json'), rawText, 'utf8');
            if (!response.ok) {
                let message = `HTTP ${response.status} ${response.statusText}`;
                try {
                    const parsed = JSON.parse(rawText);
                    if (parsed.error?.message)
                        message = parsed.error.message;
                }
                catch { /* ignore */ }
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
            let parsed;
            try {
                parsed = JSON.parse(rawText);
            }
            catch {
                return { ok: false, summary: 'Qwen 返回非 JSON 响应', errorCode: 'provider_error', retryable: true };
            }
            const content = parsed.choices?.[0]?.message?.content;
            const toolCalls = parsed.choices?.[0]?.message?.tool_calls;
            const usage = qwenUsage(parsed.usage);
            ctx.reportUsage?.(usage);
            let edit = null;
            if (toolCalls?.length) {
                const call = toolCalls.find((entry) => entry.function?.name === 'write_files');
                if (call?.function?.arguments) {
                    try {
                        edit = parseJsonTolerant(call.function.arguments);
                    }
                    catch {
                        return { ok: false, summary: 'Qwen write_files 参数不是合法 JSON', errorCode: 'file_validation', retryable: true, usage };
                    }
                }
            }
            if (!edit && content) {
                try {
                    edit = parseJsonTolerant(stripCodeFence(content));
                }
                catch {
                    return { ok: false, summary: '模型输出不是合法 JSON 文件编辑协议', errorCode: 'file_validation', retryable: true, usage };
                }
            }
            if (!edit) {
                return { ok: false, summary: '模型没有返回任何文件修改', errorCode: 'provider_error', retryable: true, usage };
            }
            const editData = edit;
            const actionCount = (Array.isArray(editData.files) ? editData.files.length : 0)
                + (Array.isArray(editData.commands) ? editData.commands.length : 0)
                + (Array.isArray(editData.pptx) ? editData.pptx.length : 0);
            if (!actionCount) {
                return { ok: false, summary: '模型没有返回任何文件修改或工具动作', errorCode: 'provider_error', retryable: true, usage };
            }
            // 全部文件先验证，再写入，避免半写入。
            const writes = [];
            for (const file of (Array.isArray(editData.files) ? editData.files : [])) {
                if (!file.path || typeof file.content !== 'string') {
                    return { ok: false, summary: '文件修改项缺少 path/content', errorCode: 'provider_error', retryable: true, usage };
                }
                const normalized = (0, security_1.normalizeClaimPath)(file.path);
                if (!ctx.task.fileClaims.map(security_1.normalizeClaimPath).includes(normalized)) {
                    return {
                        ok: false,
                        summary: `模型试图修改未声明文件: ${normalized}`,
                        errorCode: 'policy',
                        retryable: false,
                        blocked: true,
                        usage,
                    };
                }
                try {
                    if (requiresEvidence && /\.[cm]?js$/i.test(normalized)) {
                        const dependency = [...file.content.matchAll(/\brequire\s*\(\s*['"]([^'"\r\n]+)['"]\s*\)/g)]
                            .map((match) => match[1]).find((name) => !isBuiltin(name));
                        if (dependency) throw new Error('验收测试使用了非内置依赖 ' + dependency);
                    }
                    validateJavaScript(file.content, normalized);
                }
                catch (error) {
                    return {
                        ok: false,
                        summary: error.message,
                        errorCode: 'file_validation',
                        retryable: true,
                        usage,
                    };
                }
                writes.push({ path: normalized, content: file.content });
            }
            for (const write of writes) {
                await ctx.tools.writeFile(write.path, write.content);
                ctx.log({ type: 'qwen.file_written', message: write.path, at: new Date().toISOString() });
            }
            const toolResult = await (0, tool_actions_1.applyToolActions)(ctx, editData, 'Qwen');
            if (!toolResult.ok)
                return { ...toolResult, usage };
            const toolSummary = (toolResult.outputs || []).map((item) => `${item.command}: ${String(item.output || '').slice(-1200)}`).join('\n');
            return {
                ok: true,
                summary: [editData.summary || 'Qwen 已写入文件，等待控制平面验收', toolSummary].filter(Boolean).join('\n').slice(0, 6000),
                usage,
            };
        }
        catch (error) {
            const aborted = controller.signal.aborted;
            return {
                ok: false,
                summary: aborted ? 'Qwen 请求超时/取消' : `Qwen 请求失败: ${error.message}`,
                errorCode: aborted ? 'timeout' : 'network',
                retryable: true,
            };
        }
        finally {
            clearTimeout(timer);
            ctx.signal.removeEventListener('abort', onAbort);
        }
    }
}
exports.QwenProvider = QwenProvider;
