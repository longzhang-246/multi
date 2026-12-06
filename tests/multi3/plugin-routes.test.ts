import assert from 'node:assert/strict';
import { PluginRoutes } from '../../src/core/multi3/plugin-routes';
import { fixture } from './plugin-fixture';
import { PluginExamService } from '../../src/core/multi3/plugin-exams';
import { catalog } from '../../src/core/multi3/plugin-catalog';

async function main() {
  const f = fixture('routes', ['file-tool']);
  const routes = new PluginRoutes(f.ctx);
  const admin = true;
  const runs = await routes.handle('GET', '/api/v3/plugins/file-tool/runs', {}, '', admin);
  assert.equal(runs.status, 200);
  assert.ok(Array.isArray((runs.body as any).runs));
  assert.equal((await routes.handle('POST', '/api/v3/plugins/file-tool/disable', {}, '', admin)).status, 200);
  assert.equal((f.db.prepare("SELECT enabled FROM plugins WHERE id='file-tool'").get() as any).enabled, 0);
  assert.equal((await routes.handle('POST', '/api/v3/plugins/file-tool/enable', {}, '', admin)).status, 200);
  assert.equal((f.db.prepare("SELECT enabled FROM plugins WHERE id='file-tool'").get() as any).enabled, 1);
  new PluginExamService(f.db).run('file-tool', catalog('file-tool').entry);
  f.qualify(f.token, 'file-tool');
  assert.equal((await routes.handle('POST', '/api/v3/plugins/file-tool/disable', {}, '', false)).status, 403);
  f.gate.authorize(f.token, f.projectId, 'file-tool', { op: 'list' });
  assert.equal((await routes.handle('PATCH', '/api/v3/plugins/file-tool/permissions', { permissions: ['file.read'] }, '', admin)).status, 200);
  assert.deepEqual(f.db.prepare("SELECT permission FROM plugin_permissions WHERE plugin_id='file-tool'").all().map((row: any) => row.permission), ['file.read']);
  const revoked = await routes.handle('POST', '/api/v3/plugins/admin/revoke', { pluginId: 'file-tool' }, '', admin);
  assert.equal(revoked.status, 200);
  assert.equal((revoked.body as any).cancelledRuns, 1);
  assert.equal((f.db.prepare("SELECT enabled FROM plugins WHERE id='file-tool'").get() as any).enabled, 0);
  assert.equal((await routes.handle('DELETE', '/api/v3/plugins/file-tool', {}, '', admin)).status, 200);
  assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM plugins WHERE id='file-tool'").get() as any).n, 0);
  console.log(JSON.stringify({ ok: true, runs: true, disable: true, enable: true, permissions: true, revoke: true, uninstall: true, nonAdminDenied: true }, null, 2));
  f.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
