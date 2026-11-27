"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.chatWithCodex = chatWithCodex;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = __importDefault(require("node:fs"));
const codex_1 = require("./providers/codex");
/** Read-only Codex CLI call for group chat; never writes to the project. */
function chatWithCodex(input) {
    const requestId = `codex_chat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const exe = (0, codex_1.findExecutable)();
    if (!exe)
        return Promise.resolve({ ok: false, reason: '未找到 Codex CLI', requestId });
    if (!input.cwd || !node_fs_1.default.existsSync(input.cwd))
        return Promise.resolve({ ok: false, reason: '项目目录不存在', requestId });
    const prompt = input.messages.map((message) => `${message.role}: ${message.content}`).join('\n\n');
    return new Promise((resolve) => {
        const child = (0, node_child_process_1.spawn)(exe, [
            'exec', '--ephemeral', '--json', '--sandbox', 'read-only', '--skip-git-repo-check',
            ...((0, codex_1.codexModelOverride)(input.model) ? ['-m', input.model] : []),
            '-C', input.cwd, prompt,
        ], { cwd: input.cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        let settled = false;
        const timer = setTimeout(() => {
            if (settled)
                return;
            settled = true;
            child.kill();
            resolve({ ok: false, reason: 'Codex 回复超时', requestId });
        }, input.timeoutMs ?? 120_000);
        child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
        child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
        child.on('error', (error) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            resolve({ ok: false, reason: error.message, requestId });
        });
        child.on('close', (code) => {
            if (settled)
                return;
            settled = true;
            clearTimeout(timer);
            const events = stdout.split(/\r?\n/).filter((line) => line.trim().startsWith('{')).map((line) => {
                try {
                    return JSON.parse(line);
                }
                catch {
                    return null;
                }
            }).filter(Boolean);
            const messages = events
                .filter((event) => event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string')
                .map((event) => String(event.item.text).trim())
                .filter(Boolean);
            const failure = events.find((event) => event.type === 'turn.failed' || event.type === 'error');
            const usageEvent = events.find((event) => event.type === 'turn.completed' && event.usage);
            if (code !== 0 && !messages.length) {
                resolve({ ok: false, reason: failure?.message || failure?.error?.message || stderr.trim().slice(0, 500) || `Codex 退出码 ${code}`, requestId });
                return;
            }
            if (!messages.length) {
                resolve({ ok: false, reason: failure?.message || failure?.error?.message || 'Codex 没有返回文本', requestId });
                return;
            }
            resolve({
                ok: true,
                content: messages[messages.length - 1],
                requestId,
                usage: {
                    inputTokens: usageEvent?.usage?.input_tokens,
                    outputTokens: usageEvent?.usage?.output_tokens,
                    calls: 1,
                },
            });
        });
    });
}
