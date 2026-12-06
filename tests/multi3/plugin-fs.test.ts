import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PluginFileAccess } from '../../src/core/multi3/plugin-fs';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-pfs-'));
  const a = path.join(root, 'a'); const b = path.join(root, 'b');
  fs.mkdirSync(a); fs.mkdirSync(b);
  fs.writeFileSync(path.join(a, 'ok.txt'), 'hello');
  fs.writeFileSync(path.join(b, 'secret.txt'), 'secret');
  const access = new PluginFileAccess([a]);
  assert.equal(access.readText('ok.txt'), 'hello');
  assert.throws(() => access.read('../b/secret.txt'), /PLUGIN_PATH_TRAVERSAL/);
  assert.throws(() => access.read(path.join(b, 'secret.txt')), /PLUGIN_PATH_INVALID/);
  assert.throws(() => access.read('missing/../../b/secret.txt'), /PLUGIN_PATH_TRAVERSAL/);
  const written = access.write('nested/new.txt', 'new');
  assert.equal(written.size, 3);
  assert.equal(access.readText('nested/new.txt'), 'new');
  access.remove('nested/new.txt');
  assert.equal(fs.existsSync(path.join(a, 'nested/new.txt')), false);
  const outside = path.join(root, 'outside'); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'x.txt'), 'x');
  const link = path.join(a, 'link');
  try {
    fs.symlinkSync(outside, link, 'junction');
    assert.throws(() => access.read('link/x.txt'), /PLUGIN_PATH_ESCAPE|PLUGIN_PATH_OUTSIDE/);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
  }
  console.log(JSON.stringify({ ok: true, traversalRejected: true, crossProjectRejected: true, symlinkChecked: fs.existsSync(link) }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
