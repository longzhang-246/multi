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
  const pass = await runner.run(process.execPath, ['-e', "console.log('ok')"], root);
  assert.equal(pass.exitCode, 0); assert.equal(pass.passed, true); assert.match(pass.stdout, /ok/);
  const fail = await runner.run(process.execPath, ['-e', 'process.exit(3)'], root);
  assert.equal(fail.exitCode, 3); assert.equal(fail.passed, false);
  const testId = runner.record(db, pass);
  assert.match(testId, /^[a-f0-9-]{36}$/);
  const gate = new QualityGate();
  assert.equal(gate.evaluate({ changedFiles: ['src/a.ts'], requiresTest: true, reportOnly: true }).ok, false);
  assert.equal(gate.evaluate({ changedFiles: [], requiresTest: true, test: pass }).ok, false);
  assert.equal(gate.evaluate({ changedFiles: ['src/a.ts'], requiresTest: true, test: fail }).ok, false);
  assert.equal(gate.evaluate({ changedFiles: ['src/a.ts'], requiresTest: true, test: pass }).ok, true);
  console.log(JSON.stringify({ ok: true, pass, fail, testId, gatePass: gate.evaluate({ changedFiles: ['src/a.ts'], requiresTest: true, test: pass }) }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
