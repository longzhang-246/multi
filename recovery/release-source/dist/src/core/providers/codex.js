"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CodexProvider = void 0;
exports.listCodexModels = listCodexModels;
exports.findExecutable = findExecutable;
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const exec_1 = require("../exec");
const model_rules_1 = require("../model-rules");
function listCodexModels() {
    const exe = findExecutable();
    if (!exe)
        return [];
    try {
        const raw = (0, node_child_process_1.execFileSync)(exe, ['debug', 'models'], {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 30000,
            stdio: ['ignore', 'pipe', 'pipe'],
            maxBuffer: 8 * 1024 * 1024,
        });
        const parsed = JSON.parse(raw);
        return (parsed.models || [])
            .filter((model) => model.slug && model.visibility === 'list' && model.supported_in_api !== false)
            .map((model) => ({ id: String(model.slug), name: String(model.display_name || model.slug) }));
    }
    catch {
        return [];
    }
}
function findExecutable() {
    const explicit = process.env.CODEX_EXE;
    if (explicit && node_fs_1.default.existsSync(explicit))
        return explicit;
    const base = node_path_1.default.join(process.env.LOCALAPPDATA || node_path_1.default.join(node_os_1.default.homedir(), 'AppData', 'Local'), 'OpenAI', 'Codex', 'bin');
    if (!node_fs_1.default.existsSync(base))
        return null;
    const candidates = [];
    for (const entry of node_fs_1.default.readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory())
            continue;
        const candidate = node_path_1.default.join(base, entry.name, 'codex.exe');
        if (node_fs_1.default.existsSync(candidate))
            candidates.push(candidate);
    }
    candidates.sort((a, b) => node_fs_1.default.statSync(b).mtimeMs - node_fs_1.default.statSync(a).mtimeMs);
    return candidates[0] || null;
}
function parseJsonLines(text) {
    const events = [];
    for (const line of text.split(/\r?\n/)) {
        if (!line.trim().startsWith('{'))
            continue;
        try {
            events.push(JSON.parse(line));
        }
        catch {
            /* 保留原始日志，解析失败不阻断 */
        }
    }
    return events;
}
function codexModelOverride(model) { return model === "codex-cli" ? undefined : model; }
exports.codexModelOverride = codexModelOverride;
class CodexProvider {
    timeoutMs;
    model;
    id = 'codex';
    kind = 'codex';
    cachedHealth = null;
    constructor(timeoutMs = 300000, model) {
        this.timeoutMs = timeoutMs;
        this.model = codexModelOverride(model);
    }
    async health() {
        if (this.cachedHealth && Date.now() - this.cachedHealth.at < 60000)
            return this.cachedHealth.value;
        const exe = findExecutable();
        if (!exe) {
            return this.remember({
                id: this.id,
                kind: this.kind,
                available: false,
                authenticated: false,
                reason: '未找到 Codex CLI',
            });
        }
        try {
            const version = (0, node_child_process_1.execFileSync)(exe, ['--version'], {
                encoding: 'utf8',
                windowsHide: true,
                timeout: 10000,
                stdio: ['ignore', 'pipe', 'pipe'],
            }).trim();
            let login = '';
            let loginExit = null;
            try {
                const status = (0, node_child_process_1.spawnSync)(exe, ['login', 'status'], {
                    encoding: 'utf8',
                    windowsHide: true,
                    timeout: 10000,
                    stdio: ['ignore', 'pipe', 'pipe'],
                });
                login = `${status.stdout || ''}\n${status.stderr || ''}`.trim();
                loginExit = status.status;
            }
            catch {
                login = '';
            }
            const authenticated = loginExit === 0 && /^\s*logged in(?:\s|$)/im.test(login) && !/\bnot logged in\b/i.test(login);
            return this.remember({
                id: this.id,
                kind: this.kind,
                available: true,
                authenticated,
                version,
                reason: authenticated ? '已登录 ChatGPT' : 'Codex CLI 已安装但未登录',
            });
        }
        catch (error) {
            return this.remember({
                id: this.id,
                kind: this.kind,
                available: false,
                authenticated: false,
                reason: `Codex 检查失败: ${error.message}`,
            });
        }
    }
    remember(value) {
        this.cachedHealth = { at: Date.now(), value };
        return value;
    }
    async run(ctx) {
        const exe = findExecutable();
        if (!exe) {
            return { ok: false, summary: '未找到 Codex CLI', errorCode: 'config', retryable: false };
        }
        const health = await this.health();
        if (!health.authenticated) {
            return { ok: false, summary: health.reason || 'Codex 未登录', errorCode: 'auth', retryable: false };
        }
        const rawPath = node_path_1.default.join(ctx.artifactDir, 'codex-events.jsonl');
        node_fs_1.default.mkdirSync(ctx.artifactDir, { recursive: true });
        const prompt = [
            '你是 Multi-AI Dev Console 的 Worker Agent。',
            ...(0, model_rules_1.modelRules)(ctx.task),
            ctx.handoffPrompt || '',
            `目标：${ctx.task.title}`,
            ctx.task.description,
            '',
            `工作区：${ctx.workspacePath}`,
            `只允许修改以下文件：${ctx.task.fileClaims.join(', ')}`,
            `验收命令（由控制平面执行，不需要你声称通过）：${ctx.task.acceptance.display}`,
            '约束：不要修改验收测试；不要访问工作区之外；不要执行危险命令；完成后用一句话总结。',
            '控制平面会独立运行测试并检查真实文件差异，你的自述不能作为完成依据。',
        ].join('\n');
        ctx.log({ type: 'codex.started', message: '启动 Codex CLI', at: new Date().toISOString() });
        const result = await (0, exec_1.runProcess)({
            file: exe,
            args: ['exec', '--ephemeral', '--json', '--sandbox', 'workspace-write', ...(this.model ? ['-m', this.model] : []), '-C', ctx.workspacePath, prompt],
            display: this.model ? `codex exec -m ${this.model}` : 'codex exec',
        }, {
            cwd: ctx.workspacePath,
            timeoutMs: this.timeoutMs,
            signal: ctx.signal,
            enforceAllowlist: false,
            maxOutputBytes: 4 * 1024 * 1024,
        });
        node_fs_1.default.writeFileSync(rawPath, result.stdout, 'utf8');
        if (result.stderr)
            node_fs_1.default.writeFileSync(node_path_1.default.join(ctx.artifactDir, 'codex-stderr.log'), result.stderr, 'utf8');
        const parsed = parseJsonLines(result.stdout);
        let sessionId;
        let failure;
        let quota = false;
        let auth = false;
        let usage;
        for (const event of parsed) {
            if (event.type === 'thread.started' && event.thread_id)
                sessionId = event.thread_id;
            if (event.type === 'error' || event.type === 'turn.failed') {
                const message = event.message || event.error?.message || 'Codex 返回错误';
                failure = message;
                if (/usage limit|quota|credits/i.test(message))
                    quota = true;
                if (/auth|login|unauthorized|401|403/i.test(message))
                    auth = true;
            }
            const anyEvent = event;
            if (anyEvent.usage) {
                usage = {
                    inputTokens: anyEvent.usage.input_tokens,
                    outputTokens: anyEvent.usage.output_tokens,
                    calls: 1,
                };
                ctx.reportUsage?.(usage);
            }
            ctx.log({
                type: `codex.${event.type || 'event'}`,
                message: event.message || event.error?.message,
                data: event,
                at: new Date().toISOString(),
            });
        }
        if (quota) {
            const retryMatch = failure?.match(/try again at ([^.\n]+)/i);
            return {
                ok: false,
                summary: failure || 'Codex 额度不足',
                errorCode: 'quota',
                retryable: false,
                blocked: true,
                sessionId,
                rawEventPath: rawPath,
                usage,
            };
        }
        if (auth) {
            return {
                ok: false,
                summary: failure || 'Codex 认证失败',
                errorCode: 'auth',
                retryable: false,
                blocked: true,
                sessionId,
                rawEventPath: rawPath,
            };
        }
        if (result.timedOut) {
            return {
                ok: false,
                summary: 'Codex 执行超时',
                errorCode: 'timeout',
                retryable: true,
                sessionId,
                rawEventPath: rawPath,
            };
        }
        const commands = parsed.filter((event) => event.type === "item.completed" && event.item?.type === "command_execution");
        const sandboxSetupFailed = (message) => /orchestrator_helper_exit_nonzero|registered Core (?:launch requires|process has no package identity)|runtime registration requires a client/i.test(message || "");
        if ((commands.length && commands.every((event) => sandboxSetupFailed(event.item.aggregated_output))) ||
            ((result.exitCode !== 0 || failure) && sandboxSetupFailed(failure || result.stderr))) {
            return { ok: false, summary: "Codex 的 Windows 沙箱无法启动命令，本次未能读取或写入项目文件。",
                errorCode: "codex_sandbox_setup", retryable: false, blocked: true, sessionId, rawEventPath: rawPath, usage };
        }
        if (result.exitCode !== 0 || failure) {
            return {
                ok: false,
                summary: failure || `Codex 退出码 ${result.exitCode}`,
                errorCode: 'provider_error',
                retryable: true,
                sessionId,
                rawEventPath: rawPath,
                usage,
            };
        }
        return {
            ok: true,
            summary: 'Codex 执行结束，等待控制平面验收',
            sessionId,
            rawEventPath: rawPath,
            usage,
        };
    }
}
exports.CodexProvider = CodexProvider;
