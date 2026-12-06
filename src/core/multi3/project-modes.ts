import fs from 'node:fs';
import { assertHostExecutionDisabled } from '../external-execution-policy';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { canonicalJson, Multi3Db, now } from './db';
import { ApprovalCenter } from './approvals';

export type ProjectMode = 'new' | 'continue' | 'analyze' | 'modify';

export function projectModificationHash(projectId: string, rootPath: string, baselineHash: string, allowedPaths: string[]): string {
  const root = fs.existsSync(rootPath) ? fs.realpathSync(rootPath) : path.resolve(rootPath);
  return crypto.createHash('sha256').update(canonicalJson({
    projectId,
    rootPath: root,
    baselineHash,
    allowedPaths: [...new Set(allowedPaths.map(item => normalizeAllowed(item)))].sort(),
    purpose: 'PROJECT_MODIFICATION'
  })).digest('hex');
}

export function projectApplicationHash(projectId: string, rootPath: string, baselineHash: string, applyPaths: string[]): string {
  const root = fs.existsSync(rootPath) ? fs.realpathSync(rootPath) : path.resolve(rootPath);
  return crypto.createHash('sha256').update(canonicalJson({
    projectId, rootPath: root, baselineHash,
    applyPaths: [...new Set(applyPaths.map(item => normalizeAllowed(item)))].sort(),
    purpose: 'PROJECT_APPLICATION'
  })).digest('hex');
}

function normalizeAllowed(value: string): string {
  const normalized = String(value || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!normalized || path.isAbsolute(normalized) || normalized.split('/').includes('..')) throw new Error('PROJECT_PATH_INVALID');
  return normalized;
}

export class ProjectModeService {
  constructor(private readonly db: Multi3Db, private readonly approvals?: ApprovalCenter) {}

  get(projectId: string): { projectId: string; mode: ProjectMode; baseline: any; approvalId: string | null } {
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const row = this.db.prepare('SELECT * FROM project_modes WHERE project_id=?').get(projectId) as any;
    if (!row) return { projectId, mode: 'analyze', baseline: null, approvalId: null };
    return { projectId, mode: row.mode, baseline: JSON.parse(row.baseline_json), approvalId: row.approval_id };
  }

  set(projectId: string, mode: ProjectMode, options: { approvalId?: string; actor?: string; allowedPaths?: string[] } = {}): any {
    if (!['new', 'continue', 'analyze', 'modify'].includes(mode)) throw new Error('PROJECT_MODE_INVALID');
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    if (mode === 'new') {
      const existing = this.db.prepare('SELECT 1 FROM project_modes WHERE project_id=?').get(projectId);
      if (existing) throw new Error('PROJECT_NEW_MODE_FORBIDDEN');
    }
    const root = fs.realpathSync(project.root_path);
    const allowedPaths = [...new Set((options.allowedPaths || []).map(normalizeAllowed))].sort();
    if (mode==='new' && (fs.lstatSync(project.root_path).isSymbolicLink() || fs.readdirSync(root).length!==0)) throw new Error('PROJECT_NEW_MODE_REQUIRES_EMPTY_ROOT');
    const initial = this.baseline(root);
    const baseline = { ...initial, currentHash: initial.hash, allowedPaths } as any;
    if (mode==='new') baseline.emptyRootAtRegistration=fs.realpathSync.native(root);
    if (mode === 'modify') {
      if (!options.approvalId) throw new Error('PROJECT_MODIFY_APPROVAL_REQUIRED');
      if (!this.approvals) throw new Error('PROJECT_APPROVAL_CENTER_REQUIRED');
      const targetHash = projectModificationHash(projectId, root, baseline.hash, allowedPaths);
      this.approvals.consume(options.approvalId, { targetType: 'PROJECT_MODIFY', targetId: projectId, targetHash, purpose: 'PROJECT_MODIFICATION' });
      const backupPath = path.join(os.tmpdir(), 'm3-project-backup', `${projectId}-${Date.now()}`);
      fs.mkdirSync(backupPath, { recursive: true }); fs.cpSync(root, backupPath, { recursive: true });
      baseline.backupPath = backupPath;
      baseline.worktreePath = this.createWorktree(projectId, root);
      baseline.approval = { approvalId: options.approvalId, targetHash, allowedPaths, rootPath: root };
    }
    this.db.prepare("INSERT INTO project_modes (project_id,mode,baseline_json,approval_id,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET mode=excluded.mode,baseline_json=excluded.baseline_json,approval_id=excluded.approval_id,updated_at=excluded.updated_at")
      .run(projectId, mode, JSON.stringify(baseline), options.approvalId || null, now());
    return { projectId, mode, baseline, approvalId: options.approvalId || null };
  }

  executionRoot(projectId: string): string {
    const current = this.get(projectId) as any;
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const root = fs.realpathSync(project.root_path);
    if (current.mode !== 'modify') return root;
    const worktreePath = current.baseline?.worktreePath;
    if (!worktreePath || !fs.existsSync(worktreePath)) throw new Error('PROJECT_WORKTREE_REQUIRED');
    return fs.realpathSync(worktreePath);
  }

  private createWorktree(projectId: string, root: string): string {
    if (!fs.existsSync(path.join(root, '.git'))) throw new Error('PROJECT_WORKTREE_REQUIRED:git');
    const worktreePath = path.join(os.tmpdir(), 'm3-project-worktrees', projectId);
    try {
      fs.rmSync(worktreePath, { recursive: true, force: true });
      execFileSync('git', ['-C', root, 'worktree', 'add', '--detach', worktreePath, 'HEAD'], { encoding: 'utf8', windowsHide: true, stdio: 'ignore' });
      return fs.realpathSync(worktreePath);
    } catch (error) {
      try { fs.rmSync(worktreePath, { recursive: true, force: true }); } catch {}
      throw new Error('PROJECT_WORKTREE_REQUIRED:create:' + (error as Error).message);
    }
  }

  assertExternalCommandAllowed(projectId:string):void {
    const current=this.get(projectId);
    const project=this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId);
    const root=fs.realpathSync.native(project.root_path);
    if(current.mode!=='new' || current.baseline?.emptyRootAtRegistration!==root ||
       fs.lstatSync(project.root_path).isSymbolicLink()) {
      throw new Error('AUTO_RUNNER_MODIFY_REQUIRES_ISOLATED_WRITER');
    }
    assertHostExecutionDisabled();
  }

  assertExecutionAllowed(projectId: string): void { this.checkAuthorization(projectId); }

  assertWritable(projectId: string, relativePath?: string, executionRoot?: string): void {
    if (!relativePath) { this.assertExecutionAllowed(projectId); throw new Error('PROJECT_PATH_REQUIRED'); }
    this.checkAuthorization(projectId, relativePath, executionRoot);
  }

  private checkAuthorization(projectId: string, relativePath?: string, executionRoot?: string): void {
    const current = this.get(projectId);
    if (current.mode !== 'new' && current.mode !== 'modify') throw new Error(`PROJECT_READ_ONLY:${current.mode}`);
    if (relativePath) {
      if (path.win32.isAbsolute(relativePath) || /[:*?~]/.test(relativePath) || relativePath.split(/[\\/]/).some(part=>/^\.git$/i.test(part)||/[. ]$/.test(part)) || relativePath.split(/[\\/]/).some(part=>!part||part==='.'||part==='..')) throw new Error('PROJECT_PATH_INVALID');
      if (executionRoot) {
        let candidate=fs.realpathSync(executionRoot);
        for (const part of relativePath.split(/[\\/]/)) {
          candidate=path.join(candidate,part);
          const stat=fs.lstatSync(candidate,{throwIfNoEntry:false});
          if (!stat) break;
          if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink!==1)) throw new Error('PROJECT_REALPATH_ESCAPE');
        }
      }
    }
    if (current.mode === 'new') return;
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    if (!this.approvals) throw new Error('PROJECT_APPROVAL_CENTER_REQUIRED');
    const approval = current.baseline?.approval;
    if (!approval?.approvalId) throw new Error('PROJECT_MODIFY_APPROVAL_REQUIRED');
    const root = fs.realpathSync(project.root_path);
    const allowedPaths: string[] = (approval.allowedPaths || current.baseline?.allowedPaths || []).map(normalizeAllowed).sort();
    if (approval.rootPath !== root) throw new Error('PROJECT_APPROVAL_ROOT_MISMATCH');
    const currentBaseline = this.baseline(root);
    const trustedHash = current.baseline?.currentHash || current.baseline?.hash;
    if (currentBaseline.hash !== trustedHash) throw new Error('PROJECT_BASELINE_DRIFT');
    this.approvals.verify(approval.approvalId, { targetType: 'PROJECT_MODIFY', targetId: projectId, targetHash: approval.targetHash, purpose: 'PROJECT_MODIFICATION' });
    if (relativePath) {
      const normalized = normalizeAllowed(relativePath);
      if (!allowedPaths.some((allowed: string) => {
        const scope=allowed.endsWith('/**') ? allowed.slice(0,-3) : allowed;
        return (!allowed.endsWith('/**') && normalized===scope) || normalized.startsWith(scope+'/');
      })) throw new Error('PROJECT_PATH_OUT_OF_SCOPE');
      const parent = path.dirname(path.resolve(root, normalized));
      const realParent = fs.existsSync(parent) ? fs.realpathSync(parent) : root;
      if (realParent !== root && !realParent.startsWith(root + path.sep)) throw new Error('PROJECT_REALPATH_ESCAPE');
    }
  }

  markWritten(projectId: string): void {
    const current = this.get(projectId) as any;
    if (current.mode !== 'modify' || !current.baseline?.approval) return;
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const root = fs.realpathSync(project.root_path);
    const currentBaseline = this.baseline(root);
    current.baseline.currentHash = currentBaseline.hash;
    current.baseline.hash = currentBaseline.hash;
    current.baseline.fileCount = currentBaseline.fileCount;
    this.db.prepare('UPDATE project_modes SET baseline_json=?,updated_at=? WHERE project_id=?').run(JSON.stringify(current.baseline), now(), projectId);
  }

  verifyBaseline(projectId: string): { ok: boolean; expected: string; actual: string } {
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const current = this.get(projectId);
    const actual = this.baseline(project.root_path).hash;
    const expected = current.baseline?.hash || '';
    const ok = Boolean(expected) && expected === actual;
    if (!ok) throw new Error('PROJECT_BASELINE_DRIFT');
    return { ok, expected, actual };
  }

  apply(projectId: string, approvalId: string, applyPaths: string[]): { applied: string[] } {
    if (!this.approvals) throw new Error('PROJECT_APPROVAL_REQUIRED');
    const current = this.get(projectId) as any;
    if (current.mode !== 'modify') throw new Error('PROJECT_APPLY_REQUIRES_MODIFY');
    const paths = [...new Set(applyPaths.map(normalizeAllowed))];
    if (!paths.length) throw new Error('PROJECT_APPLY_SCOPE_REQUIRED');
    const allowed = new Set((current.baseline?.allowedPaths || []).map(normalizeAllowed));
    if (paths.some((item) => !allowed.has(item))) throw new Error('PROJECT_APPLY_OUT_OF_SCOPE');
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const root = fs.realpathSync(project.root_path);
    const worktree = this.executionRoot(projectId);
    const targetHash = projectApplicationHash(projectId, root, current.baseline.hash, paths);
    this.approvals.consume(approvalId, { targetType: 'PROJECT_APPLICATION', targetId: projectId, targetHash, purpose: 'PROJECT_APPLICATION' }, () => {
      for (const relative of paths) {
        const source = path.join(worktree, relative); const target = path.join(root, relative);
        if (!fs.existsSync(source)) throw new Error('PROJECT_APPLY_SOURCE_MISSING');
        const stat = fs.lstatSync(source);
        if (!stat.isFile() && !stat.isDirectory()) throw new Error('PROJECT_APPLY_SOURCE_INVALID');
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.cpSync(source, target, { recursive: true, force: true });
      }
    });
    this.markWritten(projectId);
    return { applied: paths };
  }

  recoverWorktree(projectId: string): { recovered: boolean } {
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const root = fs.realpathSync(project.root_path);
    const worktree = this.executionRoot(projectId);
    if (path.resolve(worktree) === path.resolve(root)) throw new Error('PROJECT_WORKTREE_IS_ROOT');
    fs.rmSync(worktree, { recursive: true, force: true });
    fs.cpSync(root, worktree, { recursive: true, force: true });
    return { recovered: true };
  }

  rollback(projectId: string): { restored: string[] } {
    const current = this.get(projectId) as any;
    const backupPath = current.baseline?.backupPath;
    if (!backupPath || !fs.existsSync(backupPath)) throw new Error('PROJECT_BACKUP_NOT_FOUND');
    const root = (this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any)?.root_path;
    if (!root) throw new Error('PROJECT_NOT_FOUND');
    const allowed: string[] = current.baseline.allowedPaths || [];
    if (!allowed.length) throw new Error('PROJECT_ROLLBACK_SCOPE_REQUIRED');
    const restored: string[] = [];
    for (const relative of allowed) {
      const normalized = normalizeAllowed(relative);
      const source = path.join(backupPath, normalized); const target = path.join(root, normalized);
      fs.rmSync(target, { recursive: true, force: true });
      if (fs.existsSync(source)) fs.cpSync(source, target, { recursive: true });
      restored.push(normalized);
    }
    this.markWritten(projectId);
    return { restored };
  }

  private baseline(root: string): { fileCount: number; hash: string } {
    if (!fs.existsSync(root)) return { fileCount: 0, hash: '' };
    const hash = crypto.createHash('sha256');
    let count = 0;
    const walk = (dir: string) => {
      for (const name of fs.readdirSync(dir).sort()) {
        if (name === 'node_modules' || name === '.git') continue;
        const full = path.join(dir, name); const stat = fs.lstatSync(full);
        if (stat.isDirectory()) walk(full);
        else if (stat.isFile()) { count += 1; hash.update(path.relative(root, full).replace(/\\/g, '/')); hash.update('\0'); hash.update(fs.readFileSync(full)); }
      }
    };
    walk(root);
    return { fileCount: count, hash: hash.digest('hex') };
  }
}
