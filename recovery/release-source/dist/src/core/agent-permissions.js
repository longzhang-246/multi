"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PermissionDeniedError = exports.ROLE_PERMISSION_CAPS = void 0;
exports.effectiveRolePermissions = effectiveRolePermissions;
exports.permissionLabel = permissionLabel;
exports.assertPermission = assertPermission;
exports.checkAgentPermission = checkAgentPermission;
exports.safeWorkspacePath = safeWorkspacePath;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const OPERATION_LABEL = {
    'project.read': '项目读取', 'file.read': '文件读取', 'file.write': '文件修改', 'file.delete': '文件删除',
    git: 'Git 操作', terminal: '终端执行', network: '外部网络', 'task.create': '任务创建', 'task.integrate': '任务集成',
};
const SAFE_COMMANDS = new Set(['git', 'node', 'npm']);
const DANGEROUS = /[;&|`$<>\n\r]|(^|[\s/])(rm|del|erase|format|shutdown|reg|powershell|cmd|wmic)([\s/]|$)/i;
function unwrapTerminalCommand(command) {
    let current = String(command || '').trim();
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const wrapper = /^(?:"([^"]+)"|(\S+))\s+(?:.*?\s)?\/[ck]\s+([\s\S]+)$/i.exec(current);
        if (!wrapper)
            break;
        const executable = node_path_1.default.basename(wrapper[1] || wrapper[2] || '').replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
        if (!['cmd', 'powershell', 'pwsh'].includes(executable))
            break;
        current = wrapper[3].trim().replace(/^["']|["']$/g, '').trim();
    }
    return current;
}

/** Role is a hard permission boundary; model choice never widens it. */
exports.ROLE_PERMISSION_CAPS = {
    planner: ['project.read', 'file.read'],
    worker: ['project.read', 'file.read', 'file.write', 'git', 'terminal'],
    fixer: ['project.read', 'file.read', 'file.write', 'git', 'terminal'],
    reviewer: ['project.read', 'file.read', 'terminal'],
    tester: ['project.read', 'file.read', 'terminal'],
    integrator: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'],
};
function effectiveRolePermissions(role, permissions) {
    if (!Array.isArray(permissions))
        return permissions;
    const cap = exports.ROLE_PERMISSION_CAPS[String(role || '').toLowerCase()];
    if (!cap)
        return permissions;
    return permissions.filter((permission) => cap.includes(permission));
}
function permissionLabel(operation) { return OPERATION_LABEL[operation]; }
class PermissionDeniedError extends Error {
    decision;
    errorCode = 'permission_denied';
    constructor(decision) {
        super(decision.reason);
        this.decision = decision;
        this.name = 'PermissionDeniedError';
    }
}
exports.PermissionDeniedError = PermissionDeniedError;
function assertPermission(request) {
    const decision = checkAgentPermission(request);
    if (!decision.allowed)
        throw new PermissionDeniedError(decision);
    return decision;
}
/**
 * All Agent tool calls go through this function. A legacy task (no agentProfileId) is explicitly
 * marked legacy for backwards compatibility; configured Agents always default-deny.
 */
function checkAgentPermission(request) {
    const at = new Date().toISOString();
    const base = {
        operation: request.operation, target: String(request.target || request.url || request.command || ''),
        agentId: request.agentId || '', agentProfileId: request.agentProfileId || '', taskId: request.taskId || '',
        runId: request.runId || '', projectId: request.projectId || '', at,
    };
    if (!request.agentProfileId) {
        if (Array.isArray(request.permissions)) {
            request = { ...request, lifecycle: 'ENABLED' };
        }
        else {
            const cap = exports.ROLE_PERMISSION_CAPS[String(request.role || '').toLowerCase()];
            if (!cap)
                return { ...base, allowed: false, legacy: true, rule: 'legacy-role-missing', reason: '旧任务没有权限快照，也没有可识别的任务职务，默认拒绝' };
            const operation = request.operation === 'file.delete' ? 'file.write' : request.operation;
            if (!cap.includes(operation))
                return { ...base, allowed: false, legacy: true, rule: `legacy-role-${operation}`, reason: `旧任务职务 ${request.role} 不允许${OPERATION_LABEL[request.operation]}` };
            request = { ...request, lifecycle: 'ENABLED', permissions: cap };
        }
    }
    if (request.lifecycle !== 'ENABLED')
        return { ...base, allowed: false, legacy: false, rule: 'agent-disabled', reason: `Agent 生命周期为 ${request.lifecycle || '未配置'}，默认拒绝` };
    const permissions = request.permissions;
    if (!Array.isArray(permissions))
        return { ...base, allowed: false, legacy: false, rule: 'permissions-missing', reason: '未配置权限，默认拒绝' };
    const permission = request.operation === 'file.delete' ? 'file.write' : request.operation;
    if (!permissions.includes(permission))
        return { ...base, allowed: false, legacy: false, rule: `missing-${permission}`, reason: `缺少${OPERATION_LABEL[request.operation]}权限，默认拒绝` };
    if (request.workspaceRoot && ['file.read', 'file.write', 'file.delete'].includes(request.operation)) {
        const safety = safeWorkspacePath(request.workspaceRoot, request.target || '', request.operation);
        if (!safety.ok)
            return { ...base, allowed: false, legacy: false, rule: 'path-escape', reason: safety.reason };
    }
    if (request.operation === 'terminal') {
        const command = unwrapTerminalCommand(request.command);
        if (DANGEROUS.test(command))
            return { ...base, allowed: false, legacy: false, rule: 'terminal-dangerous', reason: '终端命令包含高风险字符或命令，拒绝' };
        const firstToken = command.trim().split(/\s+/)[0] || '';
        const executable = node_path_1.default.basename(firstToken.replace(/^["']|["']$/g, '')).replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
        if (!SAFE_COMMANDS.has(executable || ''))
            return { ...base, allowed: false, legacy: false, rule: 'terminal-allowlist', reason: '终端命令不在允许列表（git/node/npm）' };
    }
    if (request.operation === 'network') {
        let url;
        try {
            url = new URL(String(request.url || ''));
        }
        catch {
            return { ...base, allowed: false, legacy: false, rule: 'network-url', reason: '网络目标不是合法 URL' };
        }
        if (!['https:', 'http:'].includes(url.protocol))
            return { ...base, allowed: false, legacy: false, rule: 'network-protocol', reason: '仅允许 HTTP(S) 网络访问' };
        if (['localhost', '127.0.0.1', '::1'].includes(url.hostname) || /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname)) {
            return { ...base, allowed: false, legacy: false, rule: 'network-private', reason: '禁止访问本机/私网地址' };
        }
    }
    return { ...base, allowed: true, legacy: false, rule: `allow-${request.operation}`, reason: '权限通过' };
}
function safeWorkspacePath(root, relativePath, operation = 'file.read') {
    const raw = String(relativePath || '');
    if (!raw || raw.includes('\0') || node_path_1.default.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw))
        return { ok: false, reason: '拒绝绝对路径或空路径' };
    if (raw.includes('\\'))
        return { ok: false, reason: '拒绝非标准路径分隔符' };
    const parts = raw.split('/');
    if (parts.some((part) => part === '..' || part === '.'))
        return { ok: false, reason: '拒绝路径穿越' };
    const resolvedRoot = node_path_1.default.resolve(root);
    const target = node_path_1.default.resolve(resolvedRoot, raw);
    if (target !== resolvedRoot && !target.startsWith(resolvedRoot + node_path_1.default.sep))
        return { ok: false, reason: '目标在项目目录之外' };
    try {
        const realRoot = node_fs_1.default.realpathSync.native(resolvedRoot);
        if (operation === 'file.read') {
            if (!node_fs_1.default.existsSync(target))
                return { ok: false, reason: '文件不存在' };
            const realTarget = node_fs_1.default.realpathSync.native(target);
            if (realTarget !== realRoot && !realTarget.startsWith(realRoot + node_path_1.default.sep))
                return { ok: false, reason: '符号链接指向项目目录之外' };
        }
        else {
            let parent = node_path_1.default.dirname(target);
            while (!node_fs_1.default.existsSync(parent) && parent !== node_path_1.default.dirname(parent))
                parent = node_path_1.default.dirname(parent);
            const realParent = node_fs_1.default.realpathSync.native(parent);
            if (realParent !== realRoot && !realParent.startsWith(realRoot + node_path_1.default.sep))
                return { ok: false, reason: '写入目标父目录在项目目录之外' };
            if (node_fs_1.default.existsSync(target)) {
                const realTarget = node_fs_1.default.realpathSync.native(target);
                if (realTarget !== realRoot && !realTarget.startsWith(realRoot + node_path_1.default.sep))
                    return { ok: false, reason: '符号链接指向项目目录之外' };
            }
        }
    }
    catch (error) {
        return { ok: false, reason: `路径安全校验失败：${error.message}` };
    }
    return { ok: true, absolute: target, reason: '路径安全' };
}
