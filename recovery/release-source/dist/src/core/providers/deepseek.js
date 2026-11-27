"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeepSeekProvider = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const security_1 = require("../security");
const model_config_1 = require("../model-config");
const model_rules_1 = require("../model-rules");
const token_budget_1 = require("../token-budget");
const tool_actions_1 = require("../tool-actions");
function stripCodeFence(text) {
    const trimmed = text.trim();
    const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
    return match ? match[1] : trimmed;
}
/**
 * DeepSeek OpenAI-compatible adapter.
 * V1 使用严格 JSON 文件编辑协议；不假设模型支持 native tool calling。
 */
class DeepSeekProvider {
    id = 'deepseek';
    kind = 'deepseek';
    apiKey;
    baseUrl;
    model;
    timeoutMs;
    fetchImpl;
    constructor(options = {}) {
        this.apiKey = options.apiKey ?? process.env.DEEPSEEK_API_KEY ?? '';
        this.baseUrl = (options.baseUrl ?? process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com').replace(/\/+$/, '');
        this.model = (0, model_config_1.modelFor)('deepseek', options.model ?? process.env.DEEPSEEK_MODEL);
        this.timeoutMs = options.timeoutMs ?? 300000;
        this.fetchImpl =
            options.fetchImpl ??
                ((input, init) => globalThis.fetch(input, init));
    }
    async health() {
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
    async run(ctx) {
        if (!this.apiKey) {
            return { ok: false, summary: '未配置 DEEPSEEK_API_KEY', errorCode: 'auth', retryable: false, blocked: true };
        }
        const fileContext = [];
        for (const claim of ctx.task.fileClaims) {
            const normalized = (0, security_1.normalizeClaimPath)(claim);
            try {
                fileContext.push({ path: normalized, content: (0, token_budget_1.clipCodeText)(await ctx.tools.readFile(normalized), token_budget_1.TOKEN_BUDGET.fileChars) });
            }
            catch {
                fileContext.push({ path: normalized, content: '[文件尚不存在]' });
            }
        }
        const prompt = [
            '你是 Multi-AI Dev Console 的 Worker Agent。',
            ...(0, model_rules_1.modelRules)(ctx.task),
            ctx.handoffPrompt || '',
            `目标：${ctx.task.title}`,
            ctx.task.description,
            `只允许修改这些文件：${ctx.task.fileClaims.join(', ')}`,
            `验收命令（由控制平面执行）：${ctx.task.acceptance.display}`,
            '',
            '已有文件内容：',
            ...fileContext.map((file) => `--- ${file.path} ---\n${file.content}`),
            '',
            '只返回一个 JSON 对象，不要 Markdown 代码块：',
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
            node_fs_1.default.mkdirSync(ctx.artifactDir, { recursive: true });
            node_fs_1.default.writeFileSync(node_path_1.default.join(ctx.artifactDir, 'deepseek-response.json'), rawText, 'utf8');
            if (!response.ok) {
                let message = `HTTP ${response.status} ${response.statusText}`;
                try {
                    const parsed = JSON.parse(rawText);
                    if (parsed.error?.message)
                        message = parsed.error.message;
                }
                catch {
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
            let parsed;
            try {
                parsed = JSON.parse(rawText);
            }
            catch {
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
            let edit;
            try {
                edit = JSON.parse(stripCodeFence(content));
            }
            catch {
                return { ok: false, summary: '模型输出不是合法 JSON 文件编辑协议', errorCode: 'provider_error', retryable: true };
            }
            const actionCount = (Array.isArray(edit.files) ? edit.files.length : 0)
                + (Array.isArray(edit.commands) ? edit.commands.length : 0)
                + (Array.isArray(edit.pptx) ? edit.pptx.length : 0);
            if (!actionCount) {
                return { ok: false, summary: '模型没有返回任何文件修改或工具动作', errorCode: 'provider_error', retryable: true };
            }
            for (const file of edit.files) {
                if (!file.path || typeof file.content !== 'string') {
                    return { ok: false, summary: '文件修改项缺少 path/content', errorCode: 'provider_error', retryable: true };
                }
                const normalized = (0, security_1.normalizeClaimPath)(file.path);
                if (!ctx.task.fileClaims.map(security_1.normalizeClaimPath).includes(normalized)) {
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
            const toolResult = await (0, tool_actions_1.applyToolActions)(ctx, edit, 'DeepSeek');
            if (!toolResult.ok)
                return toolResult;
            const toolSummary = (toolResult.outputs || []).map((item) => `${item.command}: ${String(item.output || '').slice(-1200)}`).join('\n');
            return {
                ok: true,
                summary: [edit.summary || 'DeepSeek 已写入文件，等待控制平面验收', toolSummary].filter(Boolean).join('\n').slice(0, 6000),
                usage: {
                    inputTokens: parsed.usage?.prompt_tokens,
                    outputTokens: parsed.usage?.completion_tokens,
                    calls: 1,
                },
            };
        }
        catch (error) {
            const aborted = controller.signal.aborted;
            return {
                ok: false,
                summary: aborted ? 'DeepSeek 请求超时/取消' : `DeepSeek 请求失败: ${error.message}`,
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
exports.DeepSeekProvider = DeepSeekProvider;
