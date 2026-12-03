import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runPluginProcess } from '../../src/core/multi3/plugin-host';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-file-plugin-'));
  const project = path.join(root, 'project'); fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'a.txt'), 'hello');
  const entry = path.resolve(__dirname, '../../../plugins/file-tool/index.js');
  const write = await runPluginProcess(entry, { root: project, op: 'write', path: 'src/new.txt', content: 'new content' }, 3000);
  assert.equal(write.ok, true);
  assert.equal(fs.readFileSync(path.join(project, 'src/new.txt'), 'utf8'), 'new content');
  const read = await runPluginProcess(entry, { root: project, op: 'read', path: 'src/new.txt' }, 3000);
  assert.deepEqual(read.output, { content: 'new content' });
  const hash = await runPluginProcess(entry, { root: project, op: 'hash', path: 'a.txt' }, 3000);
  assert.equal((hash.output as any).sha256.length, 64);
  const diff = await runPluginProcess(entry, { root: project, op: 'diff', a: 'a.txt', b: 'src/new.txt' }, 3000);
  assert.equal((diff.output as any).changed, true);
  const escape = await runPluginProcess(entry, { root: project, op: 'read', path: '../secret.txt' }, 3000);
  assert.equal(escape.ok, false); assert.match(escape.error || '', /PLUGIN_PATH_TRAVERSAL/);
  const remove = await runPluginProcess(entry, { root: project, op: 'delete', path: 'src/new.txt' }, 3000);
  assert.equal(remove.ok, true);
  assert.equal(fs.existsSync(path.join(project, 'src/new.txt')), false);
  console.log(JSON.stringify({ ok: true, write: write.output, read: read.output, diffChanged: (diff.output as any).changed, escapeRejected: true, deleted: true }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
