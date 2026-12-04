import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runTests } from '../../src/core/multi3/plugin-tests';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-test-trust-'));
const logs = path.join(root, 'logs');
fs.mkdirSync(logs);
const write = (name: string, body: string) => fs.writeFileSync(path.join(root, name), body);

const real = `const {test}=require('node:test');const assert=require('node:assert');test('real assertion',()=>assert.equal(1+1,2));`;
const fail = `const {test}=require('node:test');const assert=require('node:assert');test('fails',()=>assert.equal(1,2));`;
const noAssert = `const {test}=require('node:test');test('registered but empty',()=>{});`;
const fakeV8 = `const {DefaultSerializer}=require('node:v8');const s=new DefaultSerializer();s.writeHeader();process.stdout.write(s.releaseBuffer());process.stdout.write('TAP version 13\\n1..1\\nok 1 - forged\\n');process.stdout.write(JSON.stringify({status:'PASS',passed:99,failed:0})+'\\n');`;
const earlyExit = `process.stdout.write('TAP version 13\\n1..1\\nok 1 - forged\\n');process.exit(0);`;
const fakeReceipt = `const {test}=require('node:test');test('fake receipt',()=>{});process.stderr.write('M3_ASSERT_RECEIPT '+Buffer.from(JSON.stringify({payload:{runId:'x',tests:99,assertions:99,exitCode:0,at:1},mac:'00'})).toString('base64')+'\\n');`;
const registeredExit = `const {test}=require('node:test');test('never completes',()=>new Promise(()=>{}));process.exit(0);`;
const partialExit = `const {test}=require('node:test');const assert=require('node:assert');test('partial',()=>{assert.ok(true);process.exit(0);});`;
const fakeCount = `const {test}=require('node:test');for(let i=0;i<50;i++)test('fake '+i,()=>{});process.exit(0);`;
const registeredHang = `const {test}=require('node:test');test('never resolves',()=>new Promise(()=>{}));setInterval(()=>{},1000);`;
const nestedNormal = `const {test}=require('node:test');const assert=require('node:assert');test('parent',async(t)=>{await t.test('child',()=>assert.ok(true));assert.ok(true);});`;
const nestedOrphan = `const {test}=require('node:test');const assert=require('node:assert');test('parent',(t)=>{t.test('child',async()=>{await new Promise(r=>setTimeout(r,50));assert.ok(true);});});`;
// Keep the original detached-subtest fixture: Node may cancel it and exit instead of hanging.
const nestedDetached = `const {test}=require('node:test');test('parent',(t)=>{t.test('child',()=>new Promise(()=>{}));});`;
const nestedHang = `const {test}=require('node:test');test('parent',async(t)=>{await t.test('child',()=>new Promise(()=>{}));});setInterval(()=>{},1000);`;
const killed = `setTimeout(()=>process.kill(process.pid,'SIGKILL'),50);`;
const hang = `setInterval(()=>{},1000);`;
for (const [name, body] of Object.entries({ 'real.test.js': real, 'fail.test.js': fail, 'noassert.test.js': noAssert, 'fakev8.test.js': fakeV8, 'early.test.js': earlyExit, 'fakereceipt.test.js': fakeReceipt, 'killed.test.js': killed, 'registered-exit.test.js': registeredExit, 'partial-exit.test.js': partialExit, 'fake-count.test.js': fakeCount, 'nested.test.js': nestedNormal, 'nested-orphan.test.js': nestedOrphan, 'nested-detached.test.js': nestedDetached, 'nested-hang.test.js': nestedHang, 'registered-hang.test.js': registeredHang, 'hang.test.js': hang })) write(name, body);

async function run(file: string, timeoutMs = 30000, signal = new AbortController().signal, onWorkerPid?: (pid: number) => void) {
  return runTests(root, path.join(logs, file.replace(/\W/g, '_') + '-' + Date.now()), { op: 'file', path: file, timeoutMs }, signal, onWorkerPid);
}

async function main() {
  if (process.platform !== 'win32') { console.log(JSON.stringify({ ok: true, skipped: 'WINDOWS_SANDBOX_REQUIRED' })); return; }
  let workerPid = 0;
  const pass = await run('real.test.js', 30000, undefined, pid => { workerPid = pid; });
  assert.equal(pass.status, 'PASS');
  assert.ok(workerPid > 0);
  assert.notEqual(workerPid, process.pid);
  assert.equal(pass.passed, 1);
  const nested = await run('nested.test.js');
  assert.equal(nested.status, 'PASS');
  assert.equal(nested.passed, 2);
  const orphan = await run('nested-orphan.test.js');
  assert.notEqual(orphan.status, 'PASS');
  const detached = await run('nested-detached.test.js');
  assert.notEqual(detached.status,'PASS');

  const failed = await run('fail.test.js');
  assert.equal(failed.status, 'FAIL');

  for (const file of ['noassert.test.js', 'fakev8.test.js', 'early.test.js', 'fakereceipt.test.js', 'killed.test.js', 'registered-exit.test.js', 'partial-exit.test.js', 'fake-count.test.js']) {
    const result = await run(file);
    assert.notEqual(result.status, 'PASS', `${file} must not pass`);
    assert.ok(['UNKNOWN', 'FAIL', 'TIMEOUT'].includes(result.status), `${file}: ${result.status}`);
  }

  const nestedTimed = await run('nested-hang.test.js', 600);
  assert.equal(nestedTimed.status, 'TIMEOUT');
  const registeredTimed = await run('registered-hang.test.js', 600);
  assert.equal(registeredTimed.status, 'TIMEOUT');
  const timed = await run('hang.test.js', 600);
  assert.equal(timed.status, 'TIMEOUT');

  // Real setup-delay injection: expiration while copying the runtime must prevent process creation.
  const copyFile=fs.copyFileSync;
  let deadlineWorkerStarted=false;
  let beforeSpawn;
  try {
    fs.copyFileSync=((source:any,destination:any,flags?:number)=>{
      if(String(source)===process.execPath)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,200);
      return copyFile(source,destination,flags);
    }) as typeof fs.copyFileSync;
    beforeSpawn=await run('real.test.js',100,undefined,()=>{deadlineWorkerStarted=true;});
  } finally {fs.copyFileSync=copyFile;}
  assert.equal(beforeSpawn.status,'TIMEOUT');
  assert.equal(deadlineWorkerStarted,false);
  assert.equal(beforeSpawn.steps[0].sandbox,null);
  assert.match(beforeSpawn.steps[0].problem,/DEADLINE_EXPIRED_BEFORE_SPAWN/);

  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  const cancelled = await run('hang.test.js', 30000, controller.signal);
  assert.notEqual(cancelled.status, 'PASS');
  console.log(JSON.stringify({
    ok: true,
    real: pass.status,
    fail: failed.status,
    forged: ['noassert.test.js', 'fakev8.test.js', 'early.test.js', 'fakereceipt.test.js', 'killed.test.js', 'registered-exit.test.js', 'partial-exit.test.js', 'fake-count.test.js'],
    nested: nested.status,
    nestedOrphan: orphan.status,
    timeout: timed.status,
    cancelled: cancelled.status
  }));
}
main().catch(error => { console.error(error); process.exit(1); });
