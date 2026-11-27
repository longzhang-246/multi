"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.OpenAiProvider = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const token_budget_1 = require("../token-budget");
const model_rules_1 = require("../model-rules");
const security_1 = require("../security");
const file_content_validator_1 = require("../file-content-validator");
const gpt_supervisor_1 = require("../supervisor/gpt-supervisor");
const tool_actions_1 = require("../tool-actions");
function stripCodeFence(text) {
    const trimmed = text.trim();
    const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
    if (fenced)
        return fenced[1].trim();
    return trimmed;
}
/** 仅修复字符串内部未转义控制字符。 */
function parseJsonLoose(text) {
    const trimmed = stripCodeFence(text);
    try {
        return JSON.parse(trimmed);
    }
    catch { /* tolerant pass */ }
    let output = '';
    let inString = false;
    let escaped = false;
    for (const char of trimmed) {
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
/**
 * GPT 执行 Provider：使用 JSON 文件编辑协议，不声称拥有 native tools。
 * Qwen 仍是 Commander；GPT 只作为显式分配的执行/审查候选。
 */
class OpenAiProvider {
    id = 'openai';
    kind = 'openai';
    model;
    client;
    constructor(options = {}) {
        this.label = options.label || 'GPT';
        this.client = new gpt_supervisor_1.OpenAiGptProvider({
            ...options,
            maxOutputTokens: options.maxOutputTokens ?? Number(process.env.OPENAI_DEVELOPER_MAX_OUTPUT_TOKENS || 1024),
        });
        this.model = this.client.model;
    }
    async health() {
        const health = await this.client.checkConnection();
        return {
            id: this.id,
            kind: this.kind,
            available: health.available,
            authenticated: health.authenticated,
            reason: health.reason,
        };
    }
    async run(ctx) {
        const health = await this.health();
        if (!health.available || !health.authenticated) {
            return {
                ok: false,
                summary: health.reason || 'OpenAI GPT 不可用',
                errorCode: 'auth',
                retryable: false,
                blocked: true,
            };
        }
        const files = [];
        let fileCharsUsed = 0;
        for (const claim of new Set([...ctx.task.fileClaims, ...(ctx.task.dependencyReferenceFiles || [])])) {
            const normalized = (0, security_1.normalizeClaimPath)(claim);
            try {
                const remaining = Math.max(0, token_budget_1.TOKEN_BUDGET.totalFileChars - fileCharsUsed);
                const content = (0, token_budget_1.clipCodeText)(await ctx.tools.readFile(normalized), Math.min(token_budget_1.TOKEN_BUDGET.fileChars, remaining));
                fileCharsUsed += content.length;
                files.push({ path: normalized, content });
            }
            catch {
                files.push({ path: normalized, content: '[文件尚不存在]' });
            }
        }
        const prompt = [
            '你是 Multi-AI Dev Console 的 Developer Agent。只输出严格 JSON，不输出 Markdown。',
            ...(0, model_rules_1.modelRules)(ctx.task),
            ctx.handoffPrompt || '',
            `目标：${ctx.task.title}`,
            (0, token_budget_1.clipText)(ctx.task.description, token_budget_1.TOKEN_BUDGET.descriptionChars),
            `只允许修改：${ctx.task.fileClaims.join(', ')}`,
            `验收命令（由控制平面执行）：${(0, token_budget_1.clipText)(ctx.task.acceptance.display, 500)}`,
            '',
            '已有文件：',
            ...files.map((file) => `--- ${file.path} ---\n${file.content}`),
            '',
            '返回协议：',
            '{"summary":"一句话","files":[{"path":"src/x.js","content":"完整文件内容"}],"commands":["npm test"],"pptx":[{"output":"deliver/x.pptx","title":"标题","slides":[{"title":"页标题","bullets":["要点1","要点2"]}]}],"docx":[{"output":"deliver/x.docx","title":"标题","blocks":[{"type":"heading","text":"一级标题"},{"type":"paragraph","text":"正文"}]}],"xlsx":[{"output":"deliver/x.xlsx","sheets":[{"name":"Sheet1","rows":[["列1","列2"],["值1","值2"]]}]}]}',
            ctx.task.acceptance.allowTestEdits === true ? '本任务只允许新建声明范围内的独立测试；禁止改动现有程序与验收测试。' : 'path 必须在允许列表中；不要修改测试文件。',
            'content 必须是完整、可运行的源码；禁止输出 NUL（U+0000）、\\u0000 转义、占位符或空白内容。',
            '输出前自检 files[].content 是否包含真实实现；校验失败会被拒绝，不会写入。',
            'commands 只会在任务有 terminal 权限时按顺序执行，失败会使任务失败；不要写会破坏工作区或越界的命令。',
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
        try {
            const result = await this.client.completeWithUsage('你是严格 JSON 软件工程师，只输出 JSON。', prompt, ctx.signal);
            ctx.reportUsage?.({ inputTokens: result.usage?.inputTokens, outputTokens: result.usage?.outputTokens, calls: 1 });
            node_fs_1.default.writeFileSync(node_path_1.default.join(ctx.artifactDir, 'openai-response.json'), result.rawResponse || result.content, 'utf8');
            const contentText = String(result.content || '').trim();
            if (!contentText) {
                let finishReason = '';
                try {
                    finishReason = JSON.parse(String(result.rawResponse || '{}'))?.choices?.[0]?.finish_reason || '';
                }
                catch { /* keep generic reason */ }
                return {
                    ok: false,
                    summary: `${this.label} 只返回推理内容，没有生成最终 JSON${finishReason === 'length' ? '（输出 token 已用尽）' : ''}`,
                    errorCode: 'provider_error',
                    retryable: true,
                };
            }
            let edit;
            try {
                edit = parseJsonLoose(contentText);
            }
            catch {
                return { ok: false, summary: `${this.label} 输出不是合法 JSON 文件编辑协议`, errorCode: 'provider_error', retryable: true };
            }
            const actionCount = (Array.isArray(edit.files) ? edit.files.length : 0)
                + (Array.isArray(edit.commands) ? edit.commands.length : 0)
                + (Array.isArray(edit.pptx) ? edit.pptx.length : 0);
            if (!actionCount) {
                return { ok: false, summary: 'GPT 没有返回文件修改或工具动作', errorCode: 'provider_error', retryable: true };
            }
            for (const file of edit.files) {
                if (!file.path || typeof file.content !== 'string') {
                    return { ok: false, summary: 'GPT 文件修改缺少 path/content', errorCode: 'provider_error', retryable: true };
                }
                const normalized = (0, security_1.normalizeClaimPath)(file.path);
                try {
                    (0, file_content_validator_1.validateTextFileEdit)({
                        path: normalized,
                        content: file.content,
                        existingContent: files.find((candidate) => (0, security_1.normalizeClaimPath)(candidate.path) === normalized)?.content,
                        existingExists: files.some((candidate) => (0, security_1.normalizeClaimPath)(candidate.path) === normalized),
                        allowedPaths: ctx.task.fileClaims,
                    });
                }
                catch (error) {
                    const message = error instanceof file_content_validator_1.FileContentValidationError ? error.message : String(error);
                    ctx.log({ type: 'openai.file_rejected', message, at: new Date().toISOString() });
                    return { ok: false, summary: message, errorCode: 'file_validation', retryable: true };
                }
                if (!ctx.task.fileClaims.map(security_1.normalizeClaimPath).includes(normalized)) {
                    return {
                        ok: false,
                        summary: `GPT 试图修改未声明文件: ${normalized}`,
                        errorCode: 'policy',
                        retryable: false,
                        blocked: true,
                    };
                }
                await ctx.tools.writeFile(normalized, file.content);
                ctx.log({ type: 'openai.file_written', message: normalized, at: new Date().toISOString() });
            }
            const toolResult = await (0, tool_actions_1.applyToolActions)(ctx, edit, 'GPT');
            if (!toolResult.ok)
                return toolResult;
            const toolSummary = (toolResult.outputs || []).map((item) => `${item.command}: ${String(item.output || '').slice(-1200)}`).join('\n');
            return {
                ok: true,
                summary: [edit.summary || 'GPT 已写入文件', toolSummary].filter(Boolean).join('\n').slice(0, 6000),
                usage: { inputTokens: result.usage?.inputTokens, outputTokens: result.usage?.outputTokens, calls: 1 },
            };
        }
        catch (error) {
            return {
                ok: false,
                summary: `${this.label} 请求失败: ${error.message}`,
                errorCode: 'network',
                retryable: true,
            };
        }
    }
}
exports.OpenAiProvider = OpenAiProvider;
