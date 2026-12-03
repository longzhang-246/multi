import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runPluginProcess } from '../../src/core/multi3/plugin-host';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-plugin-host-'));
  const okPath = path.join(root, 'ok.js');
  fs.writeFileSync(okPath, "exports.run = async (input) => ({ doubled: input.n * 2 });");
  const ok = await runPluginProcess(okPath, { n: 21 }, 2000);
  assert.equal(ok.ok, true); assert.deepEqual(ok.output, { doubled: 42 });
  const hangPath = path.join(root, 'hang.js');
  fs.writeFileSync(hangPath, "exports.run = () => { setInterval(() => {}, 1000); return new Promise(() => {}); };");
  const started = Date.now();
  await assert.rejects(() => runPluginProcess(hangPath, {}, 300), /PLUGIN_TIMEOUT/);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 5000, `timeout took ${elapsed}ms`);
  const crashPath = path.join(root, 'crash.js');
  fs.writeFileSync(crashPath, "exports.run = () => { process.exit(7); };");
  const crash = await runPluginProcess(crashPath, {}, 2000);
  assert.equal(crash.ok, false); assert.notEqual(crash.exitCode, 0);
  console.log(JSON.stringify({ ok: true, successOutput: ok.output, timeoutMs: elapsed, crashExit: crash.exitCode }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
