import { Multi3Db, now } from './db';
import { catalog } from './plugin-catalog';

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions: string[];
  timeoutMs?: number;
  entry?: string;
  cost?: { currency: string; perCall?: number };
}

export class PluginRegistry {
  constructor(private readonly db: Multi3Db) {}

  install(manifest: PluginManifest): void {
    this.db.transaction(() => this.save(manifest)).immediate();
  }
  private save(manifest: PluginManifest): void {
    if (!manifest.id || !manifest.name || !manifest.version) throw new Error('PLUGIN_MANIFEST_INVALID');
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(manifest.id)) throw new Error('PLUGIN_ID_INVALID');
    if (!Array.isArray(manifest.permissions)) throw new Error('PLUGIN_PERMISSIONS_INVALID');
    const existing = this.db.prepare('SELECT id FROM plugins WHERE id=?').get(manifest.id);
    if (existing) this.replace(manifest);
    else {
      this.db.prepare('INSERT INTO plugins (id,name,version,description,manifest_json,enabled,installed_at,updated_at) VALUES (?,?,?,?,?,0,?,?)')
        .run(manifest.id, manifest.name, manifest.version, manifest.description || '', JSON.stringify(manifest), now(), now());
      this.replacePermissions(manifest);
    }
  }

  update(manifest: PluginManifest): void {
    this.db.transaction(() => this.replace(manifest)).immediate();
  }
  private replace(manifest: PluginManifest): void {
    const result = this.db.prepare('UPDATE plugins SET name=?,version=?,description=?,manifest_json=?,updated_at=? WHERE id=?')
      .run(manifest.name, manifest.version, manifest.description || '', JSON.stringify(manifest), now(), manifest.id);
    if (result.changes !== 1) throw new Error('PLUGIN_NOT_INSTALLED');
    this.replacePermissions(manifest);
  }

  private replacePermissions(manifest: PluginManifest): void {
    this.db.prepare('DELETE FROM plugin_permissions WHERE plugin_id=?').run(manifest.id);
    for (const permission of [...new Set(manifest.permissions)]) this.db.prepare('INSERT INTO plugin_permissions (plugin_id,permission) VALUES (?,?)').run(manifest.id, permission);
  }

  enable(id: string): void { this.setEnabled(id, true); }
  disable(id: string): void { this.setEnabled(id, false); }
  private setEnabled(id: string, enabled: boolean): void {
    this.db.transaction(() => {
      const result = this.db.prepare('UPDATE plugins SET enabled=?,updated_at=? WHERE id=?').run(enabled ? 1 : 0, now(), id);
      if (result.changes !== 1) throw new Error('PLUGIN_NOT_FOUND');
      if (enabled) return;
      const unused = this.db.prepare("SELECT g.run_id,g.budget_id FROM plugin_grants g JOIN plugin_runs r ON r.id=g.run_id WHERE r.plugin_id=? AND r.status='CANCEL_REQUESTED' AND g.consumed_at IS NULL").all(id);
      for (const grant of unused) {
        this.db.prepare("UPDATE plugin_runs SET status='CANCELLED',error='PLUGIN_CANCELLED',ended_at=? WHERE id=?").run(now(),grant.run_id);
        this.db.prepare('DELETE FROM plugin_locks WHERE run_id=?').run(grant.run_id);
        this.db.prepare("UPDATE budget_reservations SET status='RELEASED',settled_at=? WHERE id=? AND status='RESERVED'").run(now(),grant.budget_id);
      }
    }).immediate();
  }

  revoke(id: string): { cancelledRuns: number } {
    const plugin = this.get(id);
    if (!plugin) throw new Error('PLUGIN_NOT_FOUND');
    const activeBefore = Number((this.db.prepare("SELECT COUNT(*) AS n FROM plugin_runs WHERE plugin_id=? AND status IN ('AUTHORIZED','RUNNING','CANCEL_REQUESTED')").get(id) as any).n);
    this.disable(id);
    this.db.prepare("UPDATE plugin_runs SET status='REVOKED',error='PLUGIN_REVOKED',ended_at=? WHERE plugin_id=? AND status IN ('RUNNING','AUTHORIZED','CANCEL_REQUESTED')").run(now(), id);
    const activeAfter = Number((this.db.prepare("SELECT COUNT(*) AS n FROM plugin_runs WHERE plugin_id=? AND status IN ('AUTHORIZED','RUNNING','CANCEL_REQUESTED')").get(id) as any).n);
    return { cancelledRuns: Math.max(0, activeBefore - activeAfter) };
  }

  uninstall(id: string): void {
    this.db.transaction(() => {
      const active = this.db.prepare("SELECT COUNT(*) AS n FROM plugin_runs WHERE plugin_id=? AND status IN ('AUTHORIZED','RUNNING','CANCEL_REQUESTED')").get(id) as any;
      if (active.n > 0) throw new Error('PLUGIN_RUNS_ACTIVE');
      this.db.prepare('DELETE FROM plugin_grants WHERE run_id IN (SELECT id FROM plugin_runs WHERE plugin_id=?)').run(id);
      this.db.prepare('DELETE FROM plugin_locks WHERE run_id IN (SELECT id FROM plugin_runs WHERE plugin_id=?)').run(id);
      this.db.prepare('DELETE FROM plugin_runs WHERE plugin_id=?').run(id);
      this.db.prepare('DELETE FROM plugin_exams WHERE plugin_id=?').run(id);
      this.db.prepare('DELETE FROM agent_plugin_exams WHERE plugin_id=?').run(id);
      this.db.prepare('DELETE FROM plugin_usage WHERE plugin_id=?').run(id);
      this.db.prepare('DELETE FROM plugin_permissions WHERE plugin_id=?').run(id);
      this.db.prepare('DELETE FROM plugin_epochs WHERE plugin_id=?').run(id);
      const result = this.db.prepare('DELETE FROM plugins WHERE id=?').run(id);
      if (result.changes !== 1) throw new Error('PLUGIN_NOT_FOUND');
    })();
  }

  list(): any[] { return this.db.prepare('SELECT * FROM plugins ORDER BY id').all(); }
  get(id: string): any | undefined { return this.db.prepare('SELECT * FROM plugins WHERE id=?').get(id) as any; }

  installBuiltin(id: string) {
    const spec = catalog(id);
    this.install({id,name:id,version:'2.0.0',description:'Multi 3.0',entry:spec.entry,permissions:[...spec.permissions]});
  }

  /** Install built-in plugins once, leaving them disabled until they pass exams. */
  ensureDefaults(ids: string[] = ['file-tool', 'git-tool', 'test-runner']): string[] {
    const installed: string[] = [];
    for (const id of ids) {
      if (this.get(id)) continue;
      this.installBuiltin(id);
      installed.push(id);
    }
    return installed;
  }

  async invokeProcessed(_id:string,_input:unknown,_permissions?:string[],_timeout?:number):Promise<unknown> {
    throw new Error('PLUGIN_AUTHORIZATION_REQUIRED');
  }
  async invoke(_id:string,_input:unknown,_handler:(input:unknown)=>Promise<unknown>,_permissions?:string[],_timeout?:number):Promise<unknown> {
    throw new Error('PLUGIN_AUTHORIZATION_REQUIRED');
  }
}
