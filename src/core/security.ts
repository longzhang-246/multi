import fs from 'node:fs';
import path from 'node:path';

export class SecurityError extends Error {
  constructor(
    message: string,
    public readonly code: 'path' | 'command' | 'policy' | 'secret' = 'policy',
  ) {
    super(message);
    this.name = 'SecurityError';
  }
}

/** 规范化任务声明的相对文件路径：统一 /、去掉 ./、拒绝绝对路径和 .. */
export function normalizeClaimPath(relativePath: string): string {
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
  if (!parts.length) throw new SecurityError(`无效文件路径: ${relativePath}`, 'path');
  return parts.join('/');
}

function realPathIfExists(target: string): string | null {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return null;
  }
}

/** 返回规范化的绝对路径，并确保其在 root 内（防 symlink/junction 逃逸）。 */
export function resolveInside(root: string, relativePath: string): string {
  const normalized = normalizeClaimPath(relativePath);
  const absoluteRoot = path.resolve(root);
  const target = path.resolve(absoluteRoot, normalized);
  assertInside(absoluteRoot, target);
  return target;
}

export function assertInside(root: string, target: string): void {
  const absoluteRoot = path.resolve(root);
  const absoluteTarget = path.resolve(target);
  const rel = path.relative(absoluteRoot, absoluteTarget);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    // 检查已存在的最深祖先的真实路径，防止 symlink/junction 逃逸
    let cursor = absoluteTarget;
    while (!fs.existsSync(cursor) && cursor !== path.dirname(cursor)) {
      cursor = path.dirname(cursor);
    }
    const realRoot = realPathIfExists(absoluteRoot) || absoluteRoot;
    const realCursor = realPathIfExists(cursor) || cursor;
    const realRel = path.relative(realRoot, realCursor);
    if (realRel === '' || (!realRel.startsWith('..') && !path.isAbsolute(realRel))) return;
  }
  throw new SecurityError(`路径越界: ${target}`, 'path');
}

export interface CommandSpec {
  file: string;
  args: string[];
  display?: string;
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
  'pyinstaller',
  'pyinstaller.exe',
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
export function classifyCommand(spec: CommandSpec): {
  allowed: boolean;
  requiresApproval: boolean;
  risk: 'low' | 'medium' | 'high' | 'critical';
  reason?: string;
} {
  const base = path.basename(spec.file).toLowerCase();
  const full = [spec.file, ...spec.args].join(' ');

  if (DANGEROUS.some((pattern) => pattern.test(full))) {
    return { allowed: false, requiresApproval: true, risk: 'critical', reason: '命中危险命令规则' };
  }
  if (spec.args.some((arg) => SHELL_META.test(arg))) {
    return { allowed: false, requiresApproval: false, risk: 'high', reason: '参数包含 shell 元字符' };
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
    if (allowedNpm.has(joined)) return { allowed: true, requiresApproval: false, risk: 'low' };
    return { allowed: false, requiresApproval: true, risk: 'high', reason: `npm/npx 参数未授权: ${joined}` };
  }

  if (base.startsWith('git')) {
    const allowedGit = new Set(['status', 'diff', 'log', 'rev-parse', 'show']);
    if (spec.args[0] && allowedGit.has(spec.args[0])) {
      return { allowed: true, requiresApproval: false, risk: 'low' };
    }
    return { allowed: false, requiresApproval: true, risk: 'high', reason: `git 子命令未授权: ${spec.args[0] || ''}` };
  }

  if (base.startsWith('pyinstaller')) {
    const allowed = spec.args.every((arg) => arg === '--noconfirm' || arg === '--clean' || arg === '--onefile' || arg === '--windowed'
      || ['--name', '--distpath', '--workpath', '--specpath', '--add-data', '--collect-all'].includes(arg)
      || /^[A-Za-z0-9_.:\\/-]+$/.test(arg));
    return allowed
      ? { allowed: true, requiresApproval: false, risk: 'medium' }
      : { allowed: false, requiresApproval: true, risk: 'high', reason: 'PyInstaller 参数未授权' };
  }

  if (base.startsWith('python')) {
    return { allowed: false, requiresApproval: true, risk: 'medium', reason: 'Python 执行未授权（V1）' };
  }

  return { allowed: false, requiresApproval: true, risk: 'high', reason: `命令未授权: ${base}` };
}

/** Names exposed to planners/agents so capability expectations match the executor. */
export function allowedCommandNames(): string[] {
  return [...ALLOWED_FILES].filter((name) => !name.endsWith('.exe') && !name.endsWith('.cmd'));
}

export function assertCommandAllowed(spec: CommandSpec): void {
  const result = classifyCommand(spec);
  if (!result.allowed) throw new SecurityError(result.reason || '命令被拒绝', 'command');
}

export function assertSafeEnvValue(key: string): boolean {
  return !/api[_-]?key|token|secret|password|credential|authorization/i.test(key);
}

export function buildSafeEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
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
  const env: NodeJS.ProcessEnv = {};
  const seen = new Set<string>();
  const add = (key: string, value: string | undefined) => {
    if (value === undefined) return;
    const lower = key.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    env[key] = value;
  };
  for (const key of allow) {
    add(key, process.env[key]);
  }
  for (const [key, value] of Object.entries(extra)) {
    if (assertSafeEnvValue(key)) add(key, value);
  }
  return env;
}

export function redactSecrets(text: string): string {
  return text
    .replace(/(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{10,}/g, 'sk-***REDACTED***')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{10,}/gi, 'Bearer ***REDACTED***')
    .replace(/(authorization\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***')
    .replace(/(api[_-]?key\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***')
    .replace(/(password\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***')
    .replace(/(passwd\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***')
    .replace(/(pwd\s*[:=]\s*)([^\s,;"']+)/gi, '$1***REDACTED***');
}
