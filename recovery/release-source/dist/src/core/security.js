"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SecurityError = void 0;
exports.normalizeClaimPath = normalizeClaimPath;
exports.resolveInside = resolveInside;
exports.assertInside = assertInside;
exports.classifyCommand = classifyCommand;
exports.assertCommandAllowed = assertCommandAllowed;
exports.assertSafeEnvValue = assertSafeEnvValue;
exports.buildSafeEnv = buildSafeEnv;
exports.redactSecrets = redactSecrets;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
class SecurityError extends Error {
    code;
    constructor(message, code = 'policy') {
        super(message);
        this.code = code;
        this.name = 'SecurityError';
    }
}
exports.SecurityError = SecurityError;
/** 规范化任务声明的相对文件路径：统一 /、去掉 ./、拒绝绝对路径和 .. */
function normalizeClaimPath(relativePath) {
    if (typeof relativePath !== 'string' || !relativePath.trim()) {
        throw new SecurityError('文件路径不能为空', 'path');
    }
    const raw = relativePath.replace(/\\/g, '/').trim();
    if (raw.startsWith('/') || /^[A-Za-z]:/.test(raw) || raw.startsWith('//')) {
        throw new SecurityError(`不允许绝对路径: ${relativePath}`, 'path');
    }
    const parts = raw.split('/').filter((part) => part !== '' && part !== '.');
    if (parts.some((part) => part === '..')) {
        throw new SecurityError(`路径不允许包含 ..: ${relativePath}`, 'path');
    }
    if (!parts.length)
        throw new SecurityError(`无效文件路径: ${relativePath}`, 'path');
    return parts.join('/');
}
function realPathIfExists(target) {
    try {
        return node_fs_1.default.realpathSync.native(target);
    }
    catch {
        return null;
    }
}
/** 返回规范化的绝对路径，并确保其在 root 内（防 symlink/junction 逃逸）。 */
function resolveInside(root, relativePath) {
    const normalized = normalizeClaimPath(relativePath);
    const absoluteRoot = node_path_1.default.resolve(root);
    const target = node_path_1.default.resolve(absoluteRoot, normalized);
    assertInside(absoluteRoot, target);
    return target;
}
function assertInside(root, target) {
    const absoluteRoot = node_path_1.default.resolve(root);
    const absoluteTarget = node_path_1.default.resolve(target);
    const rel = node_path_1.default.relative(absoluteRoot, absoluteTarget);
    if (rel === '' || (!rel.startsWith('..') && !node_path_1.default.isAbsolute(rel))) {
        // 检查已存在的最深祖先的真实路径，防止 symlink/junction 逃逸
        let cursor = absoluteTarget;
        while (!node_fs_1.default.existsSync(cursor) && cursor !== node_path_1.default.dirname(cursor)) {
            cursor = node_path_1.default.dirname(cursor);
        }
        const realRoot = realPathIfExists(absoluteRoot) || absoluteRoot;
        const realCursor = realPathIfExists(cursor) || cursor;
        const realRel = node_path_1.default.relative(realRoot, realCursor);
        if (realRel === '' || (!realRel.startsWith('..') && !node_path_1.default.isAbsolute(realRel)))
            return;
    }
    throw new SecurityError(`路径越界: ${target}`, 'path');
}
const ALLOWED_FILES = new Set([
    'node',
    'node.exe',
    'npm',
    'npm.cmd',
    'npx',
    'npx.cmd',
    'git',
    'git.exe',
    'python',
    'python.exe',
]);
const DANGEROUS = [
    /rm\s+-rf/i,
    /del\s+\/[sq]/i,
    /format\s+[a-z]:/i,
    /diskpart/i,
    /shutdown/i,
    /reg\s+(add|delete)/i,
    /powershell/i,
    /cmd(\.exe)?\s*\/c/i,
    /curl|wget|invoke-webrequest|invoke-expression|iwr\b/i,
    /git\s+push/i,
    /git\s+reset\s+--hard/i,
    /git\s+clean\s+-[a-z]*f/i,
    /taskkill\s+\/im/i,
];
const SHELL_META = /[;&|`\r\n]/;
/** 对命令做静态分类；返回 requiredApproval=true 时不得执行。 */
function classifyCommand(spec, options = {}) {
    const base = node_path_1.default.basename(spec.file).toLowerCase();
    const full = [spec.file, ...spec.args].join(' ');
    if (DANGEROUS.some((pattern) => pattern.test(full))) {
        return { allowed: false, requiresApproval: true, risk: 'critical', reason: '命中危险命令规则' };
    }
    if (spec.args.some((arg) => SHELL_META.test(arg))) {
        return { allowed: false, requiresApproval: false, risk: 'high', reason: '参数包含 shell 元字符' };
    }
    if (options.projectAcceptance === true) {
        const python = /^(?:python(?:\.exe)?|py\.exe)$/i.test(base);
        const args = base === 'py.exe' && spec.args[0] === '-3' ? spec.args.slice(1) : spec.args;
        if (python && args.length === 5 && args.slice(0, 4).join(' ') === '-m unittest discover -s' &&
            ['tests', 'test', '__tests__'].includes(args[4]))
            return { allowed: true, requiresApproval: false, risk: 'low' };
    }
    if (!ALLOWED_FILES.has(base)) {
        return { allowed: false, requiresApproval: true, risk: 'high', reason: `可执行文件不在白名单: ${base}` };
    }
    if (base.startsWith('node')) {
        if (spec.args.some((arg) => ['-e', '--eval', '-p', '--print'].includes(arg))) {
            return { allowed: false, requiresApproval: true, risk: 'high', reason: '禁止 node -e/--eval 动态执行' };
        }
        return { allowed: true, requiresApproval: false, risk: 'low' };
    }
    if (base.startsWith('npm') || base.startsWith('npx')) {
        const allowedNpm = new Set(['test', 'run test', 'run build', 'run typecheck', 'tsc --noEmit']);
        const joined = spec.args.join(' ');
        if (allowedNpm.has(joined))
            return { allowed: true, requiresApproval: false, risk: 'low' };
        return { allowed: false, requiresApproval: true, risk: 'high', reason: `npm/npx 参数未授权: ${joined}` };
    }
    if (base.startsWith('git')) {
        const allowedGit = new Set(['status', 'diff', 'log', 'rev-parse', 'show']);
        if (spec.args[0] && allowedGit.has(spec.args[0])) {
            return { allowed: true, requiresApproval: false, risk: 'low' };
        }
        return { allowed: false, requiresApproval: true, risk: 'high', reason: `git 子命令未授权: ${spec.args[0] || ''}` };
    }
    if (base.startsWith('python')) {
        return { allowed: false, requiresApproval: true, risk: 'medium', reason: 'Python 执行未授权（V1）' };
    }
    return { allowed: false, requiresApproval: true, risk: 'high', reason: `命令未授权: ${base}` };
}
function assertCommandAllowed(spec, options) {
    const result = classifyCommand(spec, options);
    if (!result.allowed)
        throw new SecurityError(result.reason || '命令被拒绝', 'command');
}
function assertSafeEnvValue(key) {
    return !/api[_-]?key|token|secret|password|credential|authorization/i.test(key);
}
function buildSafeEnv(extra = {}) {
    const allow = [
        'PATH',
        'Path',
        'PATHEXT',
        'SystemRoot',
        'SystemDrive',
        'windir',
        'COMSPEC',
        'TEMP',
        'TMP',
        'USERPROFILE',
        'HOMEDRIVE',
        'HOMEPATH',
        'APPDATA',
        'LOCALAPPDATA',
        'ProgramData',
        'ProgramFiles',
        'ProgramFiles(x86)',
        'NUMBER_OF_PROCESSORS',
        'PROCESSOR_ARCHITECTURE',
        'OS',
        'NODE_ENV',
    ];
    const env = {};
    const seen = new Set();
    const add = (key, value) => {
        if (value === undefined)
            return;
        const lower = key.toLowerCase();
        if (seen.has(lower))
            return;
        seen.add(lower);
        env[key] = value;
    };
    // Keep routine Python imports from writing caches into agent worktrees.
    add('PYTHONDONTWRITEBYTECODE', '1');
    for (const key of allow) {
        add(key, process.env[key]);
    }
    for (const [key, value] of Object.entries(extra)) {
        if (assertSafeEnvValue(key))
            add(key, value);
    }
    return env;
}
function redactSecrets(text) {
    return text
        .replace(/sk-[A-Za-z0-9_-]{10,}/g, 'sk-***REDACTED***')
        .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi, 'Bearer ***REDACTED***')
        .replace(/(authorization\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***')
        .replace(/(api[_-]?key\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***')
        .replace(/(password\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***')
        .replace(/(passwd\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***')
        .replace(/(pwd\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***');
}
