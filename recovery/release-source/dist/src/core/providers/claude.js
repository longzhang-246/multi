"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ClaudeProvider = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const security_1 = require("../security");
const file_content_validator_1 = require("../file-content-validator");
const model_rules_1 = require("../model-rules");
const tool_actions_1 = require("../tool-actions");
function stripCodeFence(text) {
    const trimmed = text.trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
    return fenced ? fenced[1].trim() : trimmed;
}
function parseJsonLoose(text) {
    const trimmed = stripCodeFence(text);
    try {
        return JSON.parse(trimmed);
    }
    catch { /* tolerant pass */ }
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start)
        return JSON.parse(trimmed.slice(start, end + 1));
    throw new Error('No JSON object found');
}
/** Native Anthropic Messages adapter. Kept separate from the OpenAI-compatible adapter. */
class ClaudeProvider {
    id = 'claude';
    kind = 'claude';
    apiKey;
    baseUrl;
    model;
    maxOutputTokens;
    timeoutMs;
    fetchImpl;
    constructor(options = {}) {
        this.apiKey = options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? '';
        this.baseUrl = (options.baseUrl ?? process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '');
        this.model = options.model ?? process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-20250514';
        this.maxOutputTokens = Math.max(64, Math.min(8192, options.maxOutputTokens ?? 4096));
        this.timeoutMs = options.timeoutMs ?? 180000;
        this.fetchImpl = options.fetchImpl ?? fetch;
    }
    async health() {
        if (!this.apiKey) {
            return { id: this.id, kind: this.kind, available: false, authenticated: false, reason: '未配置 ANTHROPIC_API_KEY' };
        }
        return { id: this.id, kind: this.kind, available: true, authenticated: true, reason: `已配置 Claude Key (${this.model})` };
    }
    async run(ctx) {
        const health = await this.health();
        if (!health.available || !health.authenticated) {
            return { ok: false, summary: health.reason || 'Claude 不可用', errorCode: 'auth', retryable: false };
        }
        const files = [];
        for (const claim of ctx.task.fileClaims) {
            const normalized = (0, security_1.normalizeClaimPath)(claim);
            try {
                files.push({ path: normalized, content: await ctx.tools.readFile(normalized) });
            }
            catch {
                files.push({ path: normalized, content: '[文件尚不存在]' });
            }
        }
        const prompt = [
            '你是 Multi-AI Studio 的 Developer Agent。只输出严格 JSON，不输出 Markdown。',
            ...(0, model_rules_1.modelRules)(ctx.task),
            `目标：${ctx.task.title}`,
            ctx.task.description,
            ctx.handoffPrompt || '',
            '允许修改的文件：',
            ...ctx.task.fileClaims.map((claim) => `- ${(0, security_1.normalizeClaimPath)(claim)}`),
            '当前文件：',
            ...files.map((file) => `--- ${file.path} ---\n${file.content}`),
            '',
            '返回协议：',
            '{"summary":"一句话","files":[{"path":"src/x.js","content":"完整文件内容"}],"commands":["npm test"],"pptx":[{"output":"deliver/x.pptx","title":"标题","slides":[{"title":"页标题","bullets":["要点1","要点2"]}]}],"docx":[{"output":"deliver/x.docx","title":"标题","blocks":[{"type":"heading","text":"一级标题"},{"type":"paragraph","text":"正文"}]}],"xlsx":[{"output":"deliver/x.xlsx","sheets":[{"name":"Sheet1","rows":[["列1","列2"],["值1","值2"]]}]}]}',
            'path 必须在允许列表中；不要修改测试文件。',
            'content 必须是完整、可运行的源码；禁止占位符、NUL 或空白内容。',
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
            let parsed;
            try {
                parsed = JSON.parse(raw);
            }
            catch {
                return { ok: false, summary: 'Claude 响应不是有效 JSON', errorCode: 'provider_error', retryable: true };
            }
            const usage = parsed?.usage;
            const usageInput = {
                inputTokens: Number(usage?.input_tokens),
                outputTokens: Number(usage?.output_tokens),
                cachedInputTokens: Number(usage?.cache_read_input_tokens || 0) + Number(usage?.cache_creation_input_tokens || 0),
            };
            for (const [key, value] of Object.entries(usageInput)) {
                if (!Number.isFinite(value))
                    delete usageInput[key];
            }
            if (Object.keys(usageInput).length)
                ctx.reportUsage?.(usageInput);
            const text = Array.isArray(parsed?.content)
                ? parsed.content.filter((part) => part?.type === 'text').map((part) => String(part.text || '')).join('')
                : '';
            node_fs_1.default.writeFileSync(node_path_1.default.join(ctx.artifactDir, 'claude-response.json'), raw, 'utf8');
            let edit;
            try {
                edit = parseJsonLoose(text);
            }
            catch {
                return { ok: false, summary: 'Claude 输出不是合法 JSON 文件编辑协议', errorCode: 'provider_error', retryable: true };
            }
            const actionCount = (Array.isArray(edit.files) ? edit.files.length : 0)
                + (Array.isArray(edit.commands) ? edit.commands.length : 0)
                + (Array.isArray(edit.pptx) ? edit.pptx.length : 0);
            if (!actionCount) {
                return { ok: false, summary: 'Claude 没有返回文件修改或工具动作', errorCode: 'provider_error', retryable: true };
            }
            for (const file of (Array.isArray(edit.files) ? edit.files : [])) {
                if (!file.path || typeof file.content !== 'string') {
                    return { ok: false, summary: 'Claude 文件修改缺少 path/content', errorCode: 'provider_error', retryable: true };
                }
                const relative = (0, security_1.normalizeClaimPath)(file.path);
                try {
                    (0, file_content_validator_1.validateTextFileEdit)({
                        path: relative, content: file.content, allowedPaths: ctx.task.fileClaims,
                        existingContent: files.find((candidate) => (0, security_1.normalizeClaimPath)(candidate.path) === relative)?.content,
                        existingExists: files.some((candidate) => (0, security_1.normalizeClaimPath)(candidate.path) === relative),
                    });
                }
                catch (error) {
                    return { ok: false, summary: error instanceof file_content_validator_1.FileContentValidationError ? error.message : String(error), errorCode: 'file_validation', retryable: true };
                }
                await ctx.tools.writeFile(relative, file.content);
            }
            const toolResult = await (0, tool_actions_1.applyToolActions)(ctx, edit, 'Claude');
            if (!toolResult.ok)
                return toolResult;
            const toolSummary = (toolResult.outputs || []).map((item) => `${item.command}: ${String(item.output || '').slice(-1200)}`).join('\n');
            return { ok: true, summary: [edit.summary || 'Claude 修改已提交', toolSummary].filter(Boolean).join('\n').slice(0, 6000), usage: usageInput };
        }
        catch (error) {
            return { ok: false, summary: controller.signal.aborted ? 'Claude 请求超时' : String(error), errorCode: controller.signal.aborted ? 'timeout' : 'network', retryable: true };
        }
        finally {
            clearTimeout(timeout);
            ctx.signal.removeEventListener('abort', abort);
        }
    }
}
exports.ClaudeProvider = ClaudeProvider;
