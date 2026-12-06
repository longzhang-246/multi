import { classifyCommand } from '../security';

export interface TerminalPolicyResult {
  allowed: boolean;
  reason?: string;
}

const SHELL_META = /[&|<>;`]/;
const ABSOLUTE_PATH = /(^|[\s"'=])[A-Za-z]:[\\/]|^\\\\|(^|[\\/])\.\.([\\/]|$)/;
const DANGEROUS_WORDS = /(^|\s)(del|erase|rmdir|rd|format|diskpart|shutdown|reg|wmic|taskkill|powershell|pwsh|cmd|curl|wget|bitsadmin|sc|net)(\s|$)/i;
const SAFE_FIRST = new Set(['echo', 'dir', 'cls', 'type', 'node', 'npm', 'git', 'pwd', 'whoami', 'set', 'exit']);

/**
 * ConPTY 终端是真实用户 shell，仅靠命令白名单不能构成文件系统沙箱。
 * 这里的第一层策略：固定 cwd、禁止 cd/绝对路径/重定向/管道、限制命令族。
 * 人工输入比 Agent 输入多允许 type/whoami 等只读命令。
 */
export class TerminalCommandPolicy {
  constructor(
    private readonly protectedPaths: string[] = [],
  ) {}

  validate(line: string, source: 'agent' | 'human'): TerminalPolicyResult {
    const command = line.trim();
    if (!command) return { allowed: true };
    const lower = command.toLowerCase();
    if (this.protectedPaths.some((entry) => entry && lower.includes(entry.toLowerCase()))) {
      return { allowed: false, reason: '命令触及受保护项目/数据路径' };
    }
    if (SHELL_META.test(command)) return { allowed: false, reason: '禁止管道、重定向和命令串联' };
    if (ABSOLUTE_PATH.test(command)) return { allowed: false, reason: '禁止绝对路径和 .. 路径' };
    if (DANGEROUS_WORDS.test(command)) return { allowed: false, reason: '命中危险命令策略' };
    if (/\b(cd|chdir|pushd|popd)\b/i.test(command)) {
      return { allowed: false, reason: '禁止切换目录；终端固定在工作目录' };
    }

    const first = command.split(/\s+/)[0].toLowerCase();
    if (!SAFE_FIRST.has(first)) {
      return { allowed: false, reason: `命令未授权: ${first}` };
    }
    if (first === 'node') {
      if (!/^node\s+--test(\s|$)/i.test(command) && !/^node\s+[^-\s][^\s]*\.(js|cjs|mjs)(\s|$)/i.test(command)) {
        return { allowed: false, reason: 'node 仅允许运行相对路径脚本或 node --test' };
      }
      const check = classifyCommand({ file: 'node', args: command.split(/\s+/).slice(1) });
      if (!check.allowed) return { allowed: false, reason: check.reason || 'node 命令被策略拒绝' };
    }
    if (first === 'npm') {
      if (!/^npm\s+(test|run\s+test|run\s+build)(\s|$)/i.test(command)) {
        return { allowed: false, reason: 'npm 仅允许 test/build' };
      }
    }
    if (first === 'git') {
      if (!/^git\s+(status|diff|log|show|rev-parse)(\s|$)/i.test(command)) {
        return { allowed: false, reason: 'git 仅允许只读命令' };
      }
    }
    if (first === 'type' && source === 'agent') {
      return { allowed: false, reason: 'Agent 不得通过终端读取文件' };
    }
    if (first === 'exit' && source === 'agent') {
      return { allowed: false, reason: 'Agent 不得结束人工终端' };
    }
    if (first === 'set' || first === 'whoami') {
      if (source === 'agent') return { allowed: false, reason: 'Agent 不得使用该命令' };
    }
    return { allowed: true };
  }
}
