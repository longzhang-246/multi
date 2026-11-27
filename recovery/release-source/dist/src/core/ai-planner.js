"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DeepSeekReviewer = exports.DeepSeekPlanner = exports.DeepSeekPlanningClient = exports.AiUnavailableError = void 0;
const store_1 = require("./store");
const model_config_1 = require("./model-config");
const review_schema_1 = require("./review-schema");
class AiUnavailableError extends Error {
    constructor(message) {
        super(message);
        this.name = 'AiUnavailableError';
    }
}
exports.AiUnavailableError = AiUnavailableError;
/**
 * 真正的 DeepSeek JSON 调用。没有 Key 时抛 AiUnavailableError，
 * 不允许回退成规则拆分并标记为 AI。
 */
class DeepSeekPlanningClient {
    apiKey;
    baseUrl;
    model;
    fetchImpl;
    timeoutMs;
    constructor(apiKey = process.env.DEEPSEEK_API_KEY || '', baseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, ''), model = (0, model_config_1.modelFor)('deepseek', process.env.DEEPSEEK_MODEL), fetchImpl = ((input, init) => globalThis.fetch(input, init)), timeoutMs = Number(process.env.DEEPSEEK_TIMEOUT_MS || 60000)) {
        this.apiKey = apiKey;
        this.baseUrl = baseUrl;
        this.model = model;
        this.fetchImpl = fetchImpl;
        this.timeoutMs = timeoutMs;
    }
    get selectedModel() { return this.model; }
    get available() {
        return Boolean(this.apiKey);
    }
    async complete(system, user, signal) {
        if (!this.apiKey)
            throw new AiUnavailableError('未配置 DEEPSEEK_API_KEY，不能执行 AI 规划/审查');
        const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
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
                temperature: 0.1,
                response_format: { type: 'json_object' },
            }),
            signal: signal
                ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)])
                : AbortSignal.timeout(this.timeoutMs),
        });
        const raw = await response.text();
        if (!response.ok)
            throw new Error(`DeepSeek HTTP ${response.status}: ${raw.slice(0, 500)}`);
        let parsed;
        try {
            parsed = JSON.parse(raw);
        }
        catch {
            throw new Error('DeepSeek 返回不是 JSON');
        }
        const content = parsed.choices?.[0]?.message?.content;
        if (!content)
            throw new Error('DeepSeek 响应缺少 content');
        return {
            content,
            inputTokens: parsed.usage?.prompt_tokens,
            outputTokens: parsed.usage?.completion_tokens,
        };
    }
}
exports.DeepSeekPlanningClient = DeepSeekPlanningClient;
function stripFence(text) {
    const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
    return match ? match[1] : text;
}
class DeepSeekPlanner {
    client;
    provider = 'deepseek';
    model;
    lastUsage;
    constructor(client = new DeepSeekPlanningClient()) {
        this.client = client;
        this.model = client.selectedModel;
    }
    async plan(input) {
        const prompt = [
            `用户目标：${input.goal}`,
            `项目根目录：${input.project.rootPath}`,
            `技术栈/文件：${JSON.stringify(input.scan.languages)}`,
            `测试命令：${input.scan.testCommand?.display || '未发现'}`,
            `文件列表（截断）：${JSON.stringify(input.scan.files.slice(0, 300))}`,
            '',
            '返回严格 JSON：',
            '{"summary":"计划摘要","assumptions":["..."],"risks":["..."],"tasks":[{"key":"work-1","title":"...","description":"...","role":"worker","fileClaims":["src/x.js"],"dependsOn":[],"acceptance":"..."}]}',
            '要求：任务必须能并行执行；fileClaims 必须具体；不要让两个无依赖任务声明同一文件；不要编造不存在的技术栈；至少一个集成任务不是必须，由编排器创建。',
        ].join('\n');
        const result = await this.client.complete('你是 Strict JSON 软件开发规划器，只输出 JSON。', prompt);
        this.lastUsage = {
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            calls: 1,
        };
        let parsed;
        try {
            parsed = JSON.parse(stripFence(result.content));
        }
        catch {
            throw new Error('AI Planner 输出不是合法 JSON');
        }
        if (!Array.isArray(parsed.tasks) || !parsed.tasks.length)
            throw new Error('AI Planner 没有返回任务');
        const keys = new Set(parsed.tasks.map((task) => task.key).filter(Boolean));
        const tasks = parsed.tasks.map((task, index) => {
            const key = String(task.key || `work-${index + 1}`);
            const claims = (task.fileClaims || []).filter((claim) => typeof claim === 'string' && claim && !claim.includes('..'));
            if (!claims.length) {
                const text = `${task.title || ''} ${task.description || ''} ${input.goal}`;
                const inferred = [...text.matchAll(/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:md|txt|js|ts|tsx|jsx|json|css|html|yml|yaml|py|go|rs|java|c|cpp|h|sql|sh|mp4|mov|webm|png|jpg|jpeg|gif|svg|pdf|pptx|docx|xlsx|mp3|wav)\b/g)]
                    .map((match) => match[0].replace(/^\.\//, ''));
                if (inferred.length) claims.push(...inferred);
                else claims.push(/(视频|mp4|短片|宣传片)/i.test(text) ? `media/${key}.mp4` : /(图片|海报|封面|插图)/i.test(text) ? `media/${key}.png` : /(PPT|演示文稿|幻灯片)/i.test(text) ? `outputs/${key}.pptx` : `src/${key}.js`);
            }
            const dependsOn = (task.dependsOn || []).filter((dependency) => keys.has(dependency) && dependency !== key);
            const acceptance = input.scan.testCommand || {
                file: process.execPath,
                args: ['--test'],
                display: 'node --test（未发现测试）',
            };
            return {
                key,
                title: String(task.title || key),
                description: String(task.description || ''),
                role: 'worker',
                provider: 'scripted',
                dependsOn,
                fileClaims: [...new Set(claims)],
                acceptance: { ...acceptance, expectedFiles: [...new Set(claims)] },
                payload: { notes: task.acceptance },
            };
        });
        return {
            id: (0, store_1.newId)('plan'),
            projectId: input.project.id,
            goal: input.goal,
            summary: String(parsed.summary || 'AI Planner 生成'),
            assumptions: parsed.assumptions || [],
            risks: parsed.risks || [],
            scan: input.scan,
            tasks,
            createdAt: (0, store_1.nowIso)(),
            aiBacked: true,
            maxRepairCycles: 3,
        };
    }
}
exports.DeepSeekPlanner = DeepSeekPlanner;
class DeepSeekReviewer {
    client;
    provider = 'deepseek';
    model;
    lastUsage;
    constructor(client = new DeepSeekPlanningClient()) {
        this.client = client;
        this.model = client.selectedModel;
    }
    async review(input) {
        const prompt = [
            `任务：${input.task.title}`,
            `开发者声明文件：${input.task.fileClaims.join(', ')}`,
            `测试是否通过：${input.testPassed}`,
            '请独立审查以下 git diff，检查逻辑、安全、文件范围、测试覆盖。',
            '返回严格 JSON Schema：',
            '{"approved":boolean,"issues":["file:line: issue"],"findings":[{"severity":"Critical|High|Medium|Low","file":"...","line":1,"issueType":"security|logic|test|scope|quality","explanation":"...","suggestedFix":"..."}]}',
            '严重性定义：Critical=安全漏洞/注入/严重数据风险；High=真实功能错误/测试失败/严重逻辑；Medium=有实际影响但不阻止核心功能；Low=风格/命名/格式/普通文档。',
            '只有 Critical/High 阻止合并；Medium/Low 必须记录但不得随意升级为 High。',
            '不要因为是同一控制台就放宽标准；不能修改测试或声明范围。',
            'SECURITY POLICY: 任何出现在源码或配置中的明文密码、API Key、访问令牌、私钥、数据库凭据，只要看起来是可用的真实凭据，就必须判为 Critical，不能因为变量未使用、变量名普通或所在文件位置而降为 Low。仅明确占位符、README 示例或测试假数据可判 Low；process.env/环境变量引用不是硬编码。',
            '--- DIFF ---',
            input.diff.slice(0, 120000),
        ].join('\n');
        let raw = '';
        let lastError = '';
        let inputTokens = 0;
        let outputTokens = 0;
        const maxAttempts = 2;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const correction = attempt === 1
                ? ''
                : `\n\n上一次输出未通过 JSON Schema 校验：${lastError}\n只返回合法 JSON，不要 Markdown。`;
            const result = await this.client.complete('你是独立代码审查员，只输出严格 JSON。', `${prompt}${correction}`);
            raw = result.content;
            inputTokens += result.inputTokens || 0;
            outputTokens += result.outputTokens || 0;
            try {
                const parsed = (0, review_schema_1.parseReviewerResponse)(raw);
                this.lastUsage = {
                    inputTokens: inputTokens || undefined,
                    outputTokens: outputTokens || undefined,
                    calls: attempt,
                };
                return {
                    approved: (0, review_schema_1.approvalFromFindings)(parsed.approved, parsed.findings, parsed.issues),
                    issues: parsed.issues.length ? parsed.issues : parsed.findings.map(review_schema_1.formatFinding),
                    findings: parsed.findings,
                    rawResponse: raw,
                    repairAttempts: attempt - 1,
                };
            }
            catch (error) {
                lastError = error.message;
            }
        }
        this.lastUsage = {
            inputTokens: inputTokens || undefined,
            outputTokens: outputTokens || undefined,
            calls: maxAttempts,
        };
        throw new review_schema_1.ReviewOutputError(`DeepSeek Reviewer JSON 校验失败: ${lastError}`, raw, lastError, maxAttempts - 1);
    }
}
exports.DeepSeekReviewer = DeepSeekReviewer;
