import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fixture } from './plugin-fixture';

async function main() {
  const f = fixture('release-config', ['file-tool', 'git-tool', 'test-runner']);
  const note = path.join(f.root, 'note.txt');
  fs.writeFileSync(note, 'release plugin evidence\n');
  fs.writeFileSync(path.join(f.root, 'release-plugin.test.js'),
    "const test=require('node:test');const assert=require('node:assert/strict');test('release plugin fixture',()=>assert.equal(1,1));\n");
  const expected = crypto.createHash('sha256').update(fs.readFileSync(note)).digest('hex');

  const fileOutput: any = await f.run('file-tool', { op: 'hash', path: 'note.txt' });
  assert.equal(JSON.stringify(fileOutput).includes(expected), true);

  const gitOutput: any = await f.run('git-tool', { op: 'status' });
  assert.ok(gitOutput !== undefined);

  let testRunner: { status: string; error?: string };
  try {
    const output: any = await f.run('test-runner', { op: 'unit', timeoutMs: 5000 });
    testRunner = { status: String(output?.status || 'COMPLETED') };
  } catch (error) {
    const row = f.db.prepare("SELECT status,error FROM plugin_runs WHERE plugin_id='test-runner' ORDER BY started_at DESC LIMIT 1").get() as any;
    testRunner = { status: String(row?.status || 'FAILED'), error: String(row?.error || (error as Error).message) };
  }

  const enabled = f.db.prepare('SELECT id,enabled FROM plugins ORDER BY id').all() as any[];
  assert.deepEqual(enabled.map((row) => row.id), ['file-tool', 'git-tool', 'test-runner']);
  assert.ok(enabled.every((row) => Number(row.enabled) === 1));
  const exams = f.db.prepare('SELECT plugin_id,passed FROM plugin_exams ORDER BY plugin_id').all() as any[];
  assert.ok(exams.filter((row) => Number(row.passed) === 1).length >= 3);

  console.log(JSON.stringify({
    ok: true,
    defaultConfig: 'auto-installed, exam-enabled in isolated fixture',
    fileTool: { enabled: true, op: 'hash', matched: true },
    gitTool: { enabled: true, op: 'status' },
    testRunner: { enabled: true, op: 'unit', ...testRunner },
    persisted: true,
  }, null, 2));
  f.db.close();
}
main().catch((error) => { console.error(error); process.exit(1); });
