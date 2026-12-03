import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Multi3Db, now } from './db';

export type ProjectMode = 'new' | 'continue' | 'analyze' | 'modify';

export class ProjectModeService {
  constructor(private readonly db: Multi3Db) {}

  get(projectId: string): { projectId: string; mode: ProjectMode; baseline: any; approvalId: string | null } {
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    const row = this.db.prepare('SELECT * FROM project_modes WHERE project_id=?').get(projectId) as any;
    if (!row) return { projectId, mode: 'new', baseline: null, approvalId: null };
    return { projectId, mode: row.mode, baseline: JSON.parse(row.baseline_json), approvalId: row.approval_id };
  }

  set(projectId: string, mode: ProjectMode, options: { approvalId?: string; actor?: string; allowedPaths?: string[] } = {}): any {
    if (!['new', 'continue', 'analyze', 'modify'].includes(mode)) throw new Error('PROJECT_MODE_INVALID');
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    if (mode === 'modify' && !options.approvalId) throw new Error('PROJECT_MODIFY_APPROVAL_REQUIRED');
    const baseline = { ...this.baseline(project.root_path), allowedPaths: options.allowedPaths || [] } as any;
    if (mode === 'modify') { const backupPath = path.join(os.tmpdir(), 'm3-project-backup', `${projectId}-${Date.now()}`); fs.mkdirSync(backupPath, { recursive: true }); fs.cpSync(project.root_path, backupPath, { recursive: true }); baseline.backupPath = backupPath; }
    this.db.prepare("INSERT INTO project_modes (project_id,mode,baseline_json,approval_id,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET mode=excluded.mode,baseline_json=excluded.baseline_json,approval_id=excluded.approval_id,updated_at=excluded.updated_at")
      .run(projectId, mode, JSON.stringify(baseline), options.approvalId || null, now());
    return { projectId, mode, baseline, approvalId: options.approvalId || null };
  }

  assertWritable(projectId: string, relativePath?: string): void {
    const current = this.get(projectId);
    if (current.mode !== 'modify' && current.mode !== 'new' && current.mode !== 'continue') throw new Error(`PROJECT_READ_ONLY:${current.mode}`);
    if (current.mode === 'modify' && !current.approvalId) throw new Error('PROJECT_MODIFY_APPROVAL_REQUIRED');
    if (relativePath && current.baseline?.allowedPaths?.length) {
      const normalized = relativePath.replace(/\\/g, '/');
      if (!current.baseline.allowedPaths.some((allowed: string) => normalized === allowed || normalized.startsWith(allowed.replace(/\/$/, '') + '/'))) throw new Error('PROJECT_PATH_OUT_OF_SCOPE');
    }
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
      if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) throw new Error('PROJECT_PATH_INVALID');
      const source = path.join(backupPath, relative); const target = path.join(root, relative);
      fs.rmSync(target, { recursive: true, force: true });
      if (fs.existsSync(source)) fs.cpSync(source, target, { recursive: true });
      restored.push(relative);
    }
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
