import crypto from 'node:crypto';
import { Multi3Db, now } from './db';
import { runPluginProcess } from './plugin-host';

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
    if (!manifest.id || !manifest.name || !manifest.version) throw new Error('PLUGIN_MANIFEST_INVALID');
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(manifest.id)) throw new Error('PLUGIN_ID_INVALID');
    if (!Array.isArray(manifest.permissions)) throw new Error('PLUGIN_PERMISSIONS_INVALID');
    const existing = this.db.prepare('SELECT id FROM plugins WHERE id=?').get(manifest.id);
    if (existing) this.update(manifest);
    else {
      this.db.prepare('INSERT INTO plugins (id,name,version,description,manifest_json,enabled,installed_at,updated_at) VALUES (?,?,?,?,?,0,?,?)')
        .run(manifest.id, manifest.name, manifest.version, manifest.description || '', JSON.stringify(manifest), now(), now());
      this.replacePermissions(manifest);
    }
  }

  update(manifest: PluginManifest): void {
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
    const result = this.db.prepare('UPDATE plugins SET enabled=?,updated_at=? WHERE id=?').run(enabled ? 1 : 0, now(), id);
    if (result.changes !== 1) throw new Error('PLUGIN_NOT_FOUND');
  }

  uninstall(id: string): void {
    this.db.prepare('DELETE FROM plugin_permissions WHERE plugin_id=?').run(id);
    const result = this.db.prepare('DELETE FROM plugins WHERE id=?').run(id);
    if (result.changes !== 1) throw new Error('PLUGIN_NOT_FOUND');
  }

  list(): any[] { return this.db.prepare('SELECT * FROM plugins ORDER BY id').all(); }
  get(id: string): any | undefined { return this.db.prepare('SELECT * FROM plugins WHERE id=?').get(id) as any; }

  async invokeProcessed(id: string, input: unknown, grantedPermissions: string[] = [], timeoutMs?: number): Promise<unknown> {
    const plugin = this.get(id);
    if (!plugin) throw new Error('PLUGIN_NOT_FOUND');
    if (!plugin.enabled) throw new Error('PLUGIN_DISABLED');
    const manifest = JSON.parse(plugin.manifest_json);
    if (!manifest.entry) throw new Error('PLUGIN_ENTRY_REQUIRED');
    const declared = (this.db.prepare('SELECT permission FROM plugin_permissions WHERE plugin_id=?').all(id) as any[]).map(row => row.permission);
    const missing = declared.filter((permission: string) => !grantedPermissions.includes(permission));
    if (missing.length) throw new Error(`PLUGIN_PERMISSION_DENIED:${missing.join(',')}`);
    const runId = crypto.randomUUID();
    this.db.prepare('INSERT INTO plugin_runs (id,plugin_id,status,input_json,started_at) VALUES (?,?,?,?,?)').run(runId, id, 'RUNNING', JSON.stringify(input ?? null), now());
    try {
      const result = await runPluginProcess(manifest.entry, input, timeoutMs ?? manifest.timeoutMs ?? 5000);
      if (!result.ok) throw new Error(result.error || 'PLUGIN_FAILED');
      this.db.prepare("UPDATE plugin_runs SET status='COMPLETED',output_json=?,ended_at=? WHERE id=?").run(JSON.stringify(result.output ?? null), now(), runId);
      return result.output;
    } catch (error) {
      const message = (error as Error).message;
      const status = message === 'PLUGIN_TIMEOUT' ? 'TIMEOUT' : message === 'PLUGIN_CANCELLED' ? 'CANCELLED' : 'FAILED';
      this.db.prepare('UPDATE plugin_runs SET status=?,error=?,ended_at=? WHERE id=?').run(status, message, now(), runId);
      throw error;
    }
  }

  async invoke(id: string, input: unknown, handler: (input: unknown) => Promise<unknown>, grantedPermissions: string[] = [], timeoutMs?: number): Promise<unknown> {
    const plugin = this.get(id);
    if (!plugin) throw new Error('PLUGIN_NOT_FOUND');
    if (!plugin.enabled) throw new Error('PLUGIN_DISABLED');
    const declared = (this.db.prepare('SELECT permission FROM plugin_permissions WHERE plugin_id=?').all(id) as any[]).map(row => row.permission);
    const missing = declared.filter((permission: string) => !grantedPermissions.includes(permission));
    if (missing.length) throw new Error(`PLUGIN_PERMISSION_DENIED:${missing.join(',')}`);
    const manifest = JSON.parse(plugin.manifest_json);
    const limit = timeoutMs ?? manifest.timeoutMs ?? 5000;
    const runId = crypto.randomUUID();
    this.db.prepare('INSERT INTO plugin_runs (id,plugin_id,status,input_json,started_at) VALUES (?,?,?,?,?)').run(runId, id, 'RUNNING', JSON.stringify(input ?? null), now());
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.db.prepare("UPDATE plugin_runs SET status='TIMEOUT',error='PLUGIN_TIMEOUT',ended_at=? WHERE id=?").run(now(), runId);
        reject(new Error('PLUGIN_TIMEOUT'));
      }, limit);
      Promise.resolve().then(() => handler(input)).then(output => {
        if (settled) return; settled = true; clearTimeout(timer);
        this.db.prepare("UPDATE plugin_runs SET status='COMPLETED',output_json=?,ended_at=? WHERE id=?").run(JSON.stringify(output ?? null), now(), runId);
        resolve(output);
      }).catch(error => {
        if (settled) return; settled = true; clearTimeout(timer);
        this.db.prepare("UPDATE plugin_runs SET status='FAILED',error=?,ended_at=? WHERE id=?").run((error as Error).message, now(), runId);
        reject(error);
      });
    });
  }
}
