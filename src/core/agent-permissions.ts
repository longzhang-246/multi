import fs from 'node:fs';
import path from 'node:path';
import { ROLE_CATALOG } from './role-catalog';

export type AgentOperation = 'project.read' | 'file.read' | 'file.write' | 'file.delete' | 'git' | 'terminal' | 'network' | 'task.create' | 'task.integrate';

export interface PermissionRequest {
  agentId?: string;
  agentProfileId?: string;
  role?: string;
  permissions?: string[];
  lifecycle?: string;
  taskId?: string;
  runId?: string;
  projectId?: string;
  operation: AgentOperation;
  target?: string;
  workspaceRoot?: string;
  command?: string;
  url?: string;
}

export interface PermissionDecision {
  allowed: boolean;
  operation: AgentOperation;
  target: string;
  agentId: string;
  agentProfileId: string;
  taskId: string;
  runId: string;
  projectId: string;
  rule: string;
  reason: string;
  legacy: boolean;
  at: string;
}

const OPERATION_LABEL: Record<AgentOperation, string> = {
  'project.read': '项目读取', 'file.read': '文件读取', 'file.write': '文件修改', 'file.delete': '文件删除',
  git: 'Git 操作', terminal: '终端执行', network: '外部网络', 'task.create': '任务创建', 'task.integrate': '任务集成',
};

const SAFE_COMMANDS = new Set(['git', 'node', 'npm']);
const DANGEROUS = /[;&|`$<>\n\r]|(^|[\s/])(rm|del|erase|format|shutdown|reg|powershell|cmd|wmic)([\s/]|$)/i;

/** Role is a hard permission boundary; model choice never widens it. */
export const ROLE_PERMISSION_CAPS: Record<string, AgentOperation[]> = {
  planner: ['project.read', 'file.read'],
  worker: ['project.read', 'file.read', 'file.write', 'git', 'terminal'],
  fixer: ['project.read', 'file.read', 'file.write', 'git', 'terminal'],
  reviewer: ['project.read', 'file.read', 'terminal'],
  tester: ['project.read', 'file.read', 'terminal'],
  integrator: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'],
};

// User-facing jobs use their catalog permissions, filtered through the hard
// operation vocabulary. A renamed job never receives wider permissions.
const KNOWN_OPERATIONS = new Set<AgentOperation>([
  'project.read', 'file.read', 'file.write', 'file.delete', 'git',
  'terminal', 'network', 'task.create', 'task.integrate',
]);
for (const role of ROLE_CATALOG) {
  ROLE_PERMISSION_CAPS[role.id] = role.permissions.filter(
    (permission): permission is AgentOperation => KNOWN_OPERATIONS.has(permission as AgentOperation),
  );
}

export function effectiveRolePermissions(role: string | undefined, permissions: string[] | undefined): string[] | undefined {
  if (!Array.isArray(permissions)) return permissions;
  const cap = ROLE_PERMISSION_CAPS[String(role || '').toLowerCase()];
  if (!cap) return permissions;
  return permissions.filter((permission) => cap.includes(permission as AgentOperation));
}

export function permissionLabel(operation: AgentOperation): string { return OPERATION_LABEL[operation]; }

export class PermissionDeniedError extends Error {
  readonly errorCode = 'permission_denied';
  constructor(readonly decision: PermissionDecision) { super(decision.reason); this.name = 'PermissionDeniedError'; }
}

export function assertPermission(request: PermissionRequest): PermissionDecision {
  const decision = checkAgentPermission(request);
  if (!decision.allowed) throw new PermissionDeniedError(decision);
  return decision;
}

/**
 * All Agent tool calls go through this function. A legacy task (no agentProfileId) is explicitly
 * marked legacy for backwards compatibility; configured Agents always default-deny.
 */
export function checkAgentPermission(request: PermissionRequest): PermissionDecision {
  const at = new Date().toISOString();
  const base = {
    operation: request.operation, target: String(request.target || request.url || request.command || ''),
    agentId: request.agentId || '', agentProfileId: request.agentProfileId || '', taskId: request.taskId || '',
    runId: request.runId || '', projectId: request.projectId || '', at,
  };
  if (!request.agentProfileId) {
    if (Array.isArray(request.permissions)) {
      request = { ...request, lifecycle: 'ENABLED' };
    } else {
      const cap = ROLE_PERMISSION_CAPS[String(request.role || '').toLowerCase()];
      if (!cap) return { ...base, allowed: false, legacy: true, rule: 'legacy-role-missing', reason: '旧任务没有权限快照，也没有可识别的任务职务，默认拒绝' };
      const operation = request.operation === 'file.delete' ? 'file.write' : request.operation;
      if (!cap.includes(operation)) return { ...base, allowed: false, legacy: true, rule: `legacy-role-${operation}`, reason: `旧任务职务 ${request.role} 不允许${OPERATION_LABEL[request.operation]}` };
      request = { ...request, lifecycle: 'ENABLED', permissions: cap };
    }
  }
  if (request.lifecycle !== 'ENABLED') return { ...base, allowed: false, legacy: false, rule: 'agent-disabled', reason: `Agent 生命周期为 ${request.lifecycle || '未配置'}，默认拒绝` };
  const permissions = request.permissions;
  if (!Array.isArray(permissions)) return { ...base, allowed: false, legacy: false, rule: 'permissions-missing', reason: '未配置权限，默认拒绝' };
  const permission = request.operation === 'file.delete' ? 'file.write' : request.operation;
  if (!permissions.includes(permission)) return { ...base, allowed: false, legacy: false, rule: `missing-${permission}`, reason: `缺少${OPERATION_LABEL[request.operation]}权限，默认拒绝` };
  if (request.workspaceRoot && ['file.read', 'file.write', 'file.delete'].includes(request.operation)) {
    const safety = safeWorkspacePath(request.workspaceRoot, request.target || '', request.operation as 'file.read' | 'file.write' | 'file.delete');
    if (!safety.ok) return { ...base, allowed: false, legacy: false, rule: 'path-escape', reason: safety.reason };
  }
  if (request.operation === 'terminal') {
    const command = String(request.command || '');
    if (DANGEROUS.test(command)) return { ...base, allowed: false, legacy: false, rule: 'terminal-dangerous', reason: '终端命令包含高风险字符或命令，拒绝' };
    const executable = command.trim().split(/\s+/)[0]?.toLowerCase().replace(/\.cmd$/, '');
    if (!SAFE_COMMANDS.has(executable || '')) return { ...base, allowed: false, legacy: false, rule: 'terminal-allowlist', reason: '终端命令不在允许列表（git/node/npm）' };
  }
  if (request.operation === 'network') {
    let url: URL;
    try { url = new URL(String(request.url || '')); } catch { return { ...base, allowed: false, legacy: false, rule: 'network-url', reason: '网络目标不是合法 URL' }; }
    if (!['https:', 'http:'].includes(url.protocol)) return { ...base, allowed: false, legacy: false, rule: 'network-protocol', reason: '仅允许 HTTP(S) 网络访问' };
    if (['localhost', '127.0.0.1', '::1'].includes(url.hostname) || /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname)) {
      return { ...base, allowed: false, legacy: false, rule: 'network-private', reason: '禁止访问本机/私网地址' };
    }
  }
  return { ...base, allowed: true, legacy: false, rule: `allow-${request.operation}`, reason: '权限通过' };
}

export function safeWorkspacePath(root: string, relativePath: string, operation: 'file.read' | 'file.write' | 'file.delete' = 'file.read'): { ok: boolean; absolute?: string; reason: string } {
  const raw = String(relativePath || '');
  if (!raw || raw.includes('\0') || path.isAbsolute(raw) || /^[a-zA-Z]:/.test(raw)) return { ok: false, reason: '拒绝绝对路径或空路径' };
  if (raw.includes('\\')) return { ok: false, reason: '拒绝非标准路径分隔符' };
  const parts = raw.split('/');
  if (parts.some((part) => part === '..' || part === '.')) return { ok: false, reason: '拒绝路径穿越' };
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, raw);
  if (target !== resolvedRoot && !target.startsWith(resolvedRoot + path.sep)) return { ok: false, reason: '目标在项目目录之外' };
  try {
    const realRoot = fs.realpathSync.native(resolvedRoot);
    if (operation === 'file.read') {
      if (!fs.existsSync(target)) return { ok: false, reason: '文件不存在' };
      const realTarget = fs.realpathSync.native(target);
      if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) return { ok: false, reason: '符号链接指向项目目录之外' };
    } else {
      let parent = path.dirname(target);
      while (!fs.existsSync(parent) && parent !== path.dirname(parent)) parent = path.dirname(parent);
      const realParent = fs.realpathSync.native(parent);
      if (realParent !== realRoot && !realParent.startsWith(realRoot + path.sep)) return { ok: false, reason: '写入目标父目录在项目目录之外' };
      if (fs.existsSync(target)) {
        const realTarget = fs.realpathSync.native(target);
        if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) return { ok: false, reason: '符号链接指向项目目录之外' };
      }
    }
  } catch (error) {
    return { ok: false, reason: `路径安全校验失败：${(error as Error).message}` };
  }
  return { ok: true, absolute: target, reason: '路径安全' };
}
