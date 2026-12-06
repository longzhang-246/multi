import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { sha256 } from './json-hash';

export const nativeLauncher = path.resolve(__dirname, '../../../native/plugin-sandbox.exe');
export function privateStore(dbFile: string) {
  const parent = path.dirname(path.resolve(dbFile));
  const state = path.join(parent, 'plugin-state');
  const pool = path.join(parent, 'plugin-workspaces');
  for (const dir of [state, pool]) {
    if (process.platform === 'win32') execFileSync(nativeLauncher, ['--private-dir', dir], { windowsHide: true, shell: false });
    else {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (fs.lstatSync(dir).isSymbolicLink() || (fs.statSync(dir).mode & 0o077)) throw new Error('PLUGIN_PRIVATE_DIRECTORY_REQUIRED');
    }
  }
  return { state, pool };
}
export function relativePathParts(relative: string): string[] {
  if (typeof relative !== 'string' || !relative || path.win32.isAbsolute(relative) || path.isAbsolute(relative)) throw new Error('PLUGIN_PATH_INVALID');
  const parts = relative.split(/[\\/]/);
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || /[<>:"|?*~\x00-\x1f]|[. ]$/.test(part) ||
        /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part) ||
        /^\.git(?:$|attributes$|modules$)/i.test(part)) throw new Error('PLUGIN_PATH_INVALID');
  }
  return parts;
}
export function safePath(root: string, relative: string): string {
  let target = root;
  for (const part of relativePathParts(relative)) {
    target = path.join(target, part);
    const st = fs.lstatSync(target, { throwIfNoEntry: false });
    if (st && (st.isSymbolicLink() || (!st.isDirectory() && (!st.isFile() || st.nlink !== 1)) ||
        fs.realpathSync.native(target).toLowerCase() !== target.toLowerCase())) throw new Error('PLUGIN_PATH_ESCAPE');
  }
  return target;
}
export function filesUnder(root: string, relative = '', skip: string[] = [], rejectGit = false): string[] {
  const files: string[] = [];
  function visit(dir: string) {
    const base = dir ? safePath(root, dir) : root;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if ((!rejectGit && entry.name.toLowerCase() === '.git') || skip.includes(entry.name)) continue;
      const name = path.posix.join(dir, entry.name);
      const target = safePath(root, name);
      if (fs.statSync(target).isDirectory()) visit(name);
      else files.push(name);
    }
  }
  visit(relative); return files.sort();
}
function bytes(filename: string) {
  if (fs.statSync(filename).size > 32 * 1024 * 1024) throw new Error('PLUGIN_FILE_SIZE_LIMIT');
  return fs.readFileSync(filename);
}
export function fileOperation(root: string, q: any, approveDelete: () => void) {
  if (q.op === 'list') return { files: filesUnder(root, q.path === '.' ? '' : q.path) };
  if (q.op === 'diff') {
    const a = bytes(safePath(root, q.a)).toString('utf8'), b = bytes(safePath(root, q.b)).toString('utf8');
    return { changed: a !== b, a, b };
  }
  const file = safePath(root, q.path);
  if (q.op === 'read') return { content: bytes(file).toString('utf8') };
  if (q.op === 'hash') return { sha256: sha256(bytes(file)) };
  const previous = fs.existsSync(file) ? bytes(file) : null;
  const before = previous && sha256(previous);
  if (q.op === 'create' ? previous !== null : before !== q.expectedSha256 ||
      (q.op !== 'write' && previous === null)) throw new Error('PLUGIN_VERSION_CONFLICT');
  if (q.op === 'delete') {
    approveDelete();
    fs.unlinkSync(file);
    if (fs.existsSync(file)) throw new Error('PLUGIN_DELETE_VERIFY_FAILED');
    return { deleted: true, before };
  }
  if (!['modify','write','create'].includes(q.op) || typeof q.content !== 'string') throw new Error('PLUGIN_INVALID_WRITE');
  const content = Buffer.from(q.content);
  if (content.length > 32 * 1024 * 1024) throw new Error('PLUGIN_FILE_SIZE_LIMIT');
  const expected = sha256(content);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), '.m3-' + crypto.randomUUID());
  try {
    fs.writeFileSync(temp, content, { flag: 'wx' });
    if (sha256(bytes(temp)) !== expected) throw new Error('PLUGIN_WRITE_VERIFY_FAILED');
    fs.renameSync(temp, file);
    try {
      if (sha256(bytes(file)) !== expected) throw new Error('PLUGIN_WRITE_VERIFY_FAILED');
    } catch (error) {
      try {
        if (previous === null) fs.unlinkSync(file);
        else {
          fs.writeFileSync(temp, previous, { flag: 'wx' });
          fs.renameSync(temp, file);
        }
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'PLUGIN_WRITE_ROLLBACK_FAILED');
      }
      throw error;
    }
    return { before, after: expected, size: content.length };
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

const gitExe = process.platform === 'win32' ? path.join(process.env.ProgramW6432 || 'C:\\Program Files','Git','cmd','git.exe') : '/usr/bin/git';
export function gitOperation(root: string, repo: string, q: any) {
  const env = { SystemRoot: process.env.SystemRoot, PATH: path.dirname(gitExe), GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_ATTR_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_LITERAL_PATHSPECS: '1', LC_ALL: 'C' };
  const run = (args: string[]) => execFileSync(gitExe, args, { cwd: root, env, windowsHide: true, shell: false,
    timeout: 10000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] });
  if (!fs.existsSync(repo)) {
    if (fs.existsSync(path.join(root,'.git'))) throw new Error('PLUGIN_UNMANAGED_REPO');
    run(['init','--quiet','--initial-branch=development','--template=','--separate-git-dir',repo,'.']);
  }
  if (fs.readFileSync(path.join(root,'.git'),'utf8').trim().replace(/\\/g,'/') !== 'gitdir: ' + repo.replace(/\\/g,'/')) throw new Error('PLUGIN_REPO_BINDING');
  const git = (args: string[]) => run(['--git-dir='+repo,'--work-tree='+root,'-c','core.hooksPath='+path.join(repo,'disabled-hooks'),
    '-c','core.fsmonitor=false','-c','gc.auto=0','-c','user.name=Multi3','-c','user.email=plugin@localhost',...args]);
  const head = () => git(['rev-parse','--verify','--quiet','HEAD']).trim();
  let output: string;
  switch (q.op) {
    case 'status': output = git(['status','--short','--branch']); break;
    case 'diff': output = git(['diff','--no-ext-diff','--no-textconv',...(q.staged ? ['--cached'] : [])]); break;
    case 'log': {
      const n = q.limit ?? 10;
      if (!Number.isInteger(n) || n < 1 || n > 50) throw new Error('GIT_LIMIT_INVALID');
      output = git(['log','-n',String(n),'--oneline']); break;
    }
    case 'branch-list': output = git(['branch','--list']); break;
    case 'branch-create':
      if (typeof q.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(q.name)) throw new Error('GIT_BRANCH_INVALID');
      git(['check-ref-format','--branch',q.name]); output = git(['branch',q.name]);
      git(['show-ref','--verify','refs/heads/'+q.name]); break;
    case 'add':
      if (!Array.isArray(q.files) || !q.files.length || q.files.length > 128) throw new Error('GIT_FILES_REQUIRED');
      for (const f of q.files) {
        const target = safePath(root,f);
        if (fs.existsSync(target) && !fs.lstatSync(target).isFile()) throw new Error('GIT_FILE_REQUIRED');
      }
      output = git(['add','--',...q.files]); break;
    case 'commit':
      if (typeof q.message !== 'string' || !q.message.trim() || q.message.length>500 || q.message.includes('\0')) throw new Error('GIT_MESSAGE_INVALID');
      if (['main','master'].includes(git(['branch','--show-current']).trim())) throw new Error('GIT_PROTECTED_BRANCH');
      output = git(['commit','--no-gpg-sign','-m',q.message]); break;
    case 'conflicts': output = git(['diff','--name-only','--diff-filter=U']); break;
    default: throw new Error('GIT_OPERATION_DENIED');
  }
  let commitSha: string | null;
  try { commitSha = head(); } catch (e) { if ((e as any).status !== 1) throw e; commitSha = null; }
  if (q.op === 'commit' && !commitSha) throw new Error('GIT_COMMIT_VERIFY_FAILED');
  return { output, commitSha, ...(q.op === 'conflicts' ? { conflict: Boolean(output.trim()) } : {}) };
}
