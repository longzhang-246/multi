'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ALLOWED = new Set(['status', 'diff', 'log', 'branch', 'add', 'commit', 'rev-parse', 'merge-base', 'show']);
const BRANCH_FLAGS = new Set(['--list', '-a', '-r', '-v', '--show-current']);

function repo(root) {
  if (!root || !fs.existsSync(root)) throw new Error('GIT_ROOT_INVALID');
  const real = fs.realpathSync(root);
  if (!fs.existsSync(path.join(real, '.git'))) throw new Error('GIT_REPO_REQUIRED');
  return real;
}

function git(root, args) {
  if (!args.length || !ALLOWED.has(args[0])) throw new Error('GIT_COMMAND_DENIED');
  if (args.some(a => typeof a !== 'string' || a.includes('\0') || a.startsWith('--exec') || a === '-c')) throw new Error('GIT_ARGUMENT_DENIED');
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', timeout: 15000, maxBuffer: 1024 * 1024, windowsHide: true, shell: false });
}

exports.run = async (input) => {
  const root = repo(input.root);
  const op = input.op;
  if (op === 'status') return { output: git(root, ['status', '--short', '--branch']) };
  if (op === 'diff') return { output: git(root, ['diff', ...(input.staged ? ['--cached'] : [])]) };
  if (op === 'log') return { output: git(root, ['log', '-n', String(Math.max(1, Math.min(50, Number(input.limit || 10)))), '--oneline']) };
  if (op === 'branch-list') return { output: git(root, ['branch', '--list']) };
  if (op === 'branch-create') {
    const name = String(input.name || '');
    if (!/^[A-Za-z0-9._/-]{1,80}$/.test(name) || name.includes('..') || name.startsWith('-')) throw new Error('GIT_BRANCH_INVALID');
    return { output: git(root, ['branch', name]) };
  }
  if (op === 'add') {
    const files = (input.files || []).map(String).filter(Boolean);
    if (!files.length) throw new Error('GIT_FILES_REQUIRED');
    for (const file of files) if (path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) throw new Error('GIT_PATH_INVALID');
    return { output: git(root, ['add', '--', ...files]) };
  }
  if (op === 'commit') {
    const message = String(input.message || '').slice(0, 500);
    if (!message.trim()) throw new Error('GIT_COMMIT_MESSAGE_REQUIRED');
    return { output: git(root, ['commit', '-m', message]) };
  }
  if (op === 'conflicts') return { output: git(root, ['status', '--short']), conflict: git(root, ['status', '--short']).includes('UU ') };
  throw new Error('GIT_OP_UNSUPPORTED');
};
