"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QwenCommander = void 0;
const store_1 = require("../store");
const qwen_provider_1 = require("../providers/qwen-provider");
const review_schema_1 = require("../review-schema");
function stripFence(text) {
    const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
    return match ? match[1] : text.trim();
}
/** TODO/BOM/普通格式/命名/文档类问题不允许无条件升级为 High。 */
function calibrateFinding(finding) {
    const text = `${finding.issueType} ${finding.explanation}`;
    const lowRisk = /todo|bom|格式|命名|注释|文档|documentation|format|naming|readability|可读性/i.test(text);
    if (lowRisk && finding.severity !== 'Critical') {
        return { ...finding, severity: 'Low', suggestedFix: finding.suggestedFix || '记录即可，不必阻止合并' };
    }
    return finding;
}
/**
 * Qwen 总指挥：通过现有 Orchestrator 的 aiPlanner/aiReviewer 接口工作。
 * 它只负责规划/审核，不直接写生产文件，也不绕过 Scheduler/AgentRuntime。
 */
function assertFindingEvidence(raw, diff) {
    const findings = JSON.parse(stripFence(raw)).findings;
    const changed = diff.split(/\r?\n/).filter(line => line.startsWith('+') && !line.startsWith('+++'));
    for (const finding of Array.isArray(findings) ? findings : []) {
        if (!['critical', 'high'].includes(String(finding.severity || '').toLowerCase())) continue;
        const evidence = String(finding.evidence || '').trim();
        if (evidence.length < 6 || evidence.length > 200 || !changed.some(line => line.includes(evidence)))
            throw new Error('严重审查结论缺少可核对的变更证据，请引用 diff 新增行中的非敏感代码片段并重新审查。');
    }
}
class QwenCommander {
    qwen;
    provider = 'qwen';
    role = 'commander';
    model;
    lastUsage;
    constructor(qwen = new qwen_provider_1.QwenProvider()) {
        this.qwen = qwen;
        this.model = qwen.model;
    }
    status() {
        return { configured: Boolean(process.env.DASHSCOPE_API_KEY), provider: 'qwen', model: this.model };
    }
    async complete(system, user) {
        const messages = [
            { role: 'system', content: system },
            { role: 'user', content: user },
        ];
        const result = await this.qwen.chat(messages, { json: true });
        this.lastUsage = result.usage;
        return { content: result.content, usage: result.usage };
    }
    async plan(input) {
        const availableExecutors = Array.isArray(this.availableExecutors) && this.availableExecutors.length
            ? this.availableExecutors
            : [
                'qwen',
                ...(process.env.DEEPSEEK_API_KEY ? ['deepseek'] : []),
                ...(process.env.OPENAI_API_KEY ? ['openai'] : []),
            ];
        const fallbackExecutor = availableExecutors[0] || 'qwen';
        const memberNames = Array.isArray(this.members) ? this.members.filter(Boolean) : [];
        const prompt = [
            `用户目标：${input.goal}`,
            input.skillContext || '',
            input.requirements?.length ? "逐条覆盖以下原始需求。requirement 必须原样引用，每条需求给出负责的任务 key 和可观察的验收方法 check。若原文一条里有多个要求，必须在 check 中逐个说明；群聊里 BOSS 最新补充的交付约束也要写入实施任务与验收标准：" + JSON.stringify(input.requirements) : "",
            input.validationFeedback ? '上一版没有通过校验，请修正后重新输出完整 JSON：' + input.validationFeedback : '',
            `本群真实成员：${memberNames.length ? memberNames.join('、') : '未提供'}。ownerAgent 只能从这里选，禁止编造 Claude、其他人或不在名单里的成员。`,
            `可用执行器：${availableExecutors.join(' / ')}；不可用的不要选`,
            `项目根目录：${input.project.rootPath}`,
            `技术栈：${JSON.stringify(input.scan.languages)}`,
            `测试命令：${input.scan.testCommand?.display || '未发现'}`,
            `文件列表（截断）：${JSON.stringify(input.scan.files.slice(0, 300))}`,
            '',
            '返回严格 JSON：',
            'taskKind 通常是 general。只有用户明确要求制作视频或对视频进行审片时，才使用 video_production 或 video_review。代码审查、测试和软件验收都是 general。视频审片依赖成片制作，且由不同服务商成员负责。按用户点名与实际能力选人。',
            '{"summary":"计划摘要","deliverables":["最终可交付文件的具体相对路径"],"requirementCoverage":[{"requirement":"原始需求","taskKeys":["work-1"],"check":"如何验证该需求"}],"projectLead":"项目负责人姓名","projectLeadReason":"为什么它能负责整体交付","assumptions":["..."],"risks":["..."],"tasks":[{"key":"work-1","title":"...","description":"...","ownerAgent":"群成员姓名","taskKind":"general|video_production|video_review","executor":"qwen|deepseek|openai","fileClaims":["src/x.js"],"dependsOn":[],"acceptance":"..."}]}',
            '负责人规则：项目负责人必须能从真实成员名单里选，可以是大脑，也可以是成员；必须能规划/协调、Provider 可用、额度未耗尽、权限足够。只选一名总负责人并写入 projectLead，由大脑另选一名或多名实施人员写入各任务的 ownerAgent。总负责人负责协调和整体交付，不能同时列为实施人员。同一实施人员可以承担多项任务。',
            '交付清单必须对应 BOSS 指定的最终产物和格式。逐项分配到 fileClaims，并给出能验证真实功能的测试，不可只写泛化验收。',
            require('../delivery-contract').requestsWindowsExe(input.goal)
                ? '需求明确要求 Windows EXE。独立打包任务只能分给支持终端构建的 Codex 或 WorkBuddy，列真实 .exe 路径、依赖及启动验收。'
                : '按用户目标选择能离线运行的最简单交付方式。用户未要求可执行打包时，无需为验证流程额外引入 EXE 或安装包。',
            '独立测试任务使用专属的新测试文件路径，不得覆盖项目已有验收测试，不与实现任务共写同一文件。依赖和文件路径必须使用逐项 JSON 数组。',
            '硬要求：每个 task 必须写 ownerAgent（群成员姓名）、交付文件、验收标准和依赖；不能写“另一位/某人”。制作任务和独立审片任务必须点名不同服务商的成员；fileClaims 必须具体；不要让两个无依赖任务声明同一文件；不要编造不存在的技术栈。',
            '如果用户要求三个模型并行，必须生成三个互不冲突的开发任务，分别把 executor 设为 deepseek、qwen、openai，各一个。',
            '不要让 Codex 自动参与；Codex quota unknown。',
            '只有在需要 GPT 独立执行/审查时才分配 openai；Qwen 始终是 Commander。',
        ].join('\n');
        const result = await this.complete('你是 Qwen 总指挥/规划器，只输出严格 JSON。', prompt);
        const parsed = JSON.parse(stripFence(result.content));
        if (!Array.isArray(parsed.tasks) || !parsed.tasks.length)
            throw new Error('Qwen Commander 没有返回任务');
        const taskKeys = new Set(parsed.tasks.map((task, index) => String(task.key || 'work-' + (index + 1))));
        function normalizeDepends(raw) {
            const values = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
            return [...new Set(values.flatMap((value) => {
                if (typeof value !== 'string' || !value.trim()) return [];
                const text = value.trim();
                if (taskKeys.has(text)) return [text];
                const parts = text.split(/[,，]/).map((part) => part.trim());
                return parts.length > 1 && parts.every((part) => taskKeys.has(part)) ? parts : [text];
            }))];
        }
        const tasks = parsed.tasks.map((task, index) => {
            const key = String(task.key || `work-${index + 1}`);
            let rawClaims = task.fileClaims;
            if (typeof rawClaims === 'string') {
                const text = rawClaims.trim();
                if (text.startsWith('[')) {
                    try {
                        const parsed = JSON.parse(text);
                        if (Array.isArray(parsed))
                            rawClaims = parsed;
                    }
                    catch { /* keep raw string */ }
                }
            }
            const projectRoot = String(input.project.rootPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
            const listedClaims = Array.isArray(rawClaims) ? rawClaims : typeof rawClaims === 'string' ? [rawClaims] : [];
            // Some planner replies put multiple paths in one list item.
            const claims = listedClaims.flatMap((claim) => {
                if (typeof claim !== 'string') return [];
                const parts = claim.split(/,\s+|，\s*/).map((part) => part.trim());
                const looksLikePath = (part) => /\.[a-z0-9]{1,10}$/i.test(part);
                return parts.length > 1 && parts.every(looksLikePath) ? parts : [claim.trim()];
            })
                .filter((claim) => typeof claim === 'string' && Boolean(claim) && !claim.includes('..'))
                .map((claim) => {
                let normalized = claim.replace(/\\/g, '/').replace(/^\.\/+/, '');
                if (projectRoot && normalized.startsWith(`${projectRoot}/`))
                    normalized = normalized.slice(projectRoot.length + 1);
                return normalized;
            });
            if (!claims.length && input.requirements?.length) throw new Error("任务缺少实际交付文件：" + key);
            if (!claims.length) {
                const text = `${task.title || ''} ${task.description || ''} ${input.goal}`;
                const inferred = [...text.matchAll(/(?:[A-Za-z0-9_.-]+\/)*[A-Za-z0-9_.-]+\.(?:md|txt|js|ts|tsx|jsx|json|css|html|yml|yaml|py|go|rs|java|c|cpp|h|sql|sh|mp4|mov|webm|png|jpg|jpeg|gif|svg|pdf|pptx|docx|xlsx|mp3|wav)\b/g)]
                    .map((match) => match[0].replace(/^\.\//, ''));
                if (inferred.length)
                    claims.push(...inferred);
            }
            if (!claims.length) {
                const text = `${task.title || ''} ${task.description || ''} ${input.goal}`;
                const fallback = /(视频|mp4|短片|宣传片)/i.test(text) ? `media/${key}.mp4`
                    : /(图片|海报|封面|插图)/i.test(text) ? `media/${key}.png`
                        : /(PPT|演示文稿|幻灯片)/i.test(text) ? `outputs/${key}.pptx`
                            : `src/${key}.js`;
                claims.push(fallback);
            }
            const acceptance = (() => {
                const claimBases = claims
                    .map((claim) => String(claim).replace(/\\/g, '/').split('/').pop() || '')
                    .map((name) => name.replace(/\.[^.]+$/, ''))
                    .filter(Boolean);
                const matchingTest = input.scan.files.find((file) => {
                    const normalized = file.replace(/\\/g, '/');
                    if (!/^tests?\//i.test(normalized) || !/\.(test|spec)\.[a-z]+$/i.test(normalized))
                        return false;
                    const base = normalized.split('/').pop()?.replace(/\.(test|spec)\.[a-z]+$/i, '') || '';
                    return claimBases.includes(base);
                });
                if (matchingTest) {
                    return {
                        file: process.execPath,
                        args: ['--test', matchingTest],
                        display: `node --test ${matchingTest}`,
                        timeoutMs: 120000,
                        expectedFiles: [...new Set(claims)],
                    };
                }
                return {
                    ...(input.scan.testCommand || { file: process.execPath, args: ['--test'], display: 'node --test' }),
                    expectedFiles: [...new Set(claims)],
                };
            })();
            const dependsOn = normalizeDepends(task.dependsOn);
            const requestedExecutor = task.executor === 'qwen' ? 'qwen'
                : task.executor === 'deepseek' ? 'deepseek'
                    : task.executor === 'openai' ? 'openai'
                        : fallbackExecutor;
            const executor = availableExecutors.includes(requestedExecutor) ? requestedExecutor : fallbackExecutor;
            const ownerAgentRaw = String(task.ownerAgent || task.agentName || '');
            const ownerAgent = memberNames.length && !memberNames.some((name) => ownerAgentRaw.includes(name) || name.includes(ownerAgentRaw))
                ? ''
                : ownerAgentRaw;
            return {
                key,
                title: String(task.title || key),
                description: String(task.description || ''),
                ownerAgent,
                taskKind: /视频|宣传片|短片|审片|[.](?:mp4|mov|webm)/i.test(input.goal) || claims.some((file) => /[.](?:mp4|mov|webm)$/i.test(file)) ? task.taskKind : 'general',
                role: 'worker',
                provider: executor,
                providerLocked: executor !== 'scripted',
                dependsOn,
                fileClaims: [...new Set(claims)],
                acceptance: { ...acceptance, expectedFiles: [...new Set(claims)] },
                payload: { notes: task.acceptance },
            };
        });
        for (let i = 0; i < tasks.length; i += 1) {
            for (let j = i + 1; j < tasks.length; j += 1) {
                const overlap = tasks[i].fileClaims.filter((claim) => tasks[j].fileClaims.includes(claim));
                if (overlap.length && !tasks[j].dependsOn.includes(tasks[i].key))
                    tasks[j].dependsOn = [...new Set([...tasks[j].dependsOn, tasks[i].key])];
            }
        }
        return {
            id: (0, store_1.newId)('plan'),
            projectId: input.project.id,
            goal: input.goal,
            projectLead: String(parsed.projectLead || ''),
            projectLeadReason: String(parsed.projectLeadReason || ''),
            summary: String(parsed.summary || 'Qwen Commander 生成'),
            requirementCoverage: parsed.requirementCoverage,
            deliverables: parsed.deliverables,
            assumptions: parsed.assumptions || [],
            risks: parsed.risks || [],
            scan: input.scan,
            tasks,
            createdAt: (0, store_1.nowIso)(),
            aiBacked: true,
            maxRepairCycles: 3,
        };
    }
    async review(input) {
        const prompt = [
            `任务：${input.task.title}`,
            `开发者声明文件：${input.task.fileClaims.join(', ')}`,
            `测试是否通过：${input.testPassed}`,
            '独立审查以下 git diff，检查逻辑、安全、范围、测试覆盖。',
            '返回严格 JSON Schema：',
            '{"approved":boolean,"issues":["file:line: issue"],"findings":[{"severity":"Critical|High|Medium|Low","file":"...","line":1,"issueType":"security|logic|test|scope|quality","explanation":"...","suggestedFix":"...","evidence":"严重问题所对应新增行的非敏感片段"}]}',
            '严重性定义：Critical=安全漏洞/注入/严重数据风险；High=真实功能错误/测试失败/严重逻辑；Medium=有实际影响但不阻止核心功能；Low=风格/命名/格式/普通文档。',
            '只有 Critical/High 阻止合并；Medium/Low 必须记录但不得随意升级为 High。',
            '不能修改测试或声明范围。Critical 或 High 必须提供 evidence，引用下方 diff 新增行中的确切非敏感代码片段。对疑似凭据只引用赋值左侧，禁止复述凭据。不得把未修改的代码当作当前任务的缺陷。',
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
            const result = await this.complete('你是独立代码审查员，只输出严格 JSON。', `${prompt}${correction}`);
            raw = result.content;
            inputTokens += result.usage?.inputTokens || 0;
            outputTokens += result.usage?.outputTokens || 0;
            try {
                const parsed = (0, review_schema_1.parseReviewerResponse)(raw);
                assertFindingEvidence(raw, input.diff.slice(0, 120000));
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
        throw new review_schema_1.ReviewOutputError(`Qwen Reviewer JSON 校验失败: ${lastError}`, raw, lastError, maxAttempts - 1);
    }
}
exports.QwenCommander = QwenCommander;
