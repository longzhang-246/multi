import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { PluginRegistry } from '../../src/core/multi3/plugins';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-plugins-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const plugins = new PluginRegistry(db);
  plugins.install({ id: 'file-tool', name: 'File Tool', version: '1.0.0', description: 'read files', permissions: ['file.read'], timeoutMs: 1000 });
  assert.equal(plugins.get('file-tool').enabled, 0);
  await assert.rejects(() => plugins.invoke('file-tool', {}, async () => 'x', ['file.read']), /PLUGIN_DISABLED/);
  plugins.enable('file-tool');
  await assert.rejects(() => plugins.invoke('file-tool', {}, async () => 'x', []), /PLUGIN_PERMISSION_DENIED:file.read/);
  const entry = path.join(root, 'entry.js'); fs.writeFileSync(entry, 'exports.run = async (input) => ({ file: input.path });');
  plugins.update({ id: 'file-tool', name: 'File Tool', version: '1.0.1', description: 'read files', permissions: ['file.read'], timeoutMs: 1000, entry });
  const processed = await plugins.invokeProcessed('file-tool', { path: 'b.txt' }, ['file.read']);
  assert.deepEqual(processed, { file: 'b.txt' });
  const output = await plugins.invoke('file-tool', { path: 'a.txt' }, async () => ({ content: 'ok' }), ['file.read']);
  assert.deepEqual(output, { content: 'ok' });
  await assert.rejects(() => plugins.invoke('file-tool', {}, () => new Promise(() => {}), ['file.read'], 30), /PLUGIN_TIMEOUT/);
  plugins.disable('file-tool');
  await assert.rejects(() => plugins.invoke('file-tool', {}, async () => 'x', ['file.read']), /PLUGIN_DISABLED/);
  const runs = db.prepare('SELECT status FROM plugin_runs ORDER BY started_at').all() as any[];
  assert.ok(runs.some(r => r.status === 'COMPLETED'));
  assert.ok(runs.some(r => r.status === 'TIMEOUT'));
  console.log(JSON.stringify({ ok: true, plugin: plugins.get('file-tool').id, runs: runs.map(r => r.status) }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
