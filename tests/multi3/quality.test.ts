import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { QualityGate, TestRunner } from '../../src/core/multi3/quality';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-quality-'));
const db = openMulti3Db(path.join(root, 'db.sqlite'));
const runner = new TestRunner();
async function main() {
  const denied = await runner.run(process.execPath, ['-e', "console.log('ok')"], root);
  assert.equal(denied.exitCode, 126);
  assert.equal(denied.passed, false);
  assert.match(denied.stderr, /EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION/);
  const pass = { ...denied, exitCode: 0, passed: true, stdout: 'ok' };
  const fail = { ...denied, exitCode: 3, passed: false };
  const testId = runner.record(db, pass);
  assert.match(testId, /^[a-f0-9-]{36}$/);
  const gate = new QualityGate();
  assert.equal(gate.evaluate({ changedFiles: ['src/a.ts'], requiresTest: true, reportOnly: true }).ok, false);
  assert.equal(gate.evaluate({ changedFiles: [], requiresTest: true, test: pass }).ok, false);
  assert.equal(gate.evaluate({ changedFiles: ['src/a.ts'], requiresTest: true, test: fail }).ok, false);
  assert.equal(gate.evaluate({ changedFiles: ['src/a.ts'], requiresTest: true, test: pass }).ok, true);
  console.log(JSON.stringify({ ok: true, denied: denied.exitCode, testId, gatePass: gate.evaluate({ changedFiles: ['src/a.ts'], requiresTest: true, test: pass }) }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
