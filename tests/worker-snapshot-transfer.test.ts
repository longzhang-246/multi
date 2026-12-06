import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { receiveWorkerSnapshot, WorkerSnapshotFile } from '../src/worker/snapshot-transfer';
import { canonicalJson, sha256 } from '../src/core/multi3/db';

test('worker snapshot copies binary and Chinese paths after validating the complete manifest', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'m3-worker-copy-'));
  try {
    const files:WorkerSnapshotFile[]=[
      {path:'src/主程序.txt',size:3,sha256:sha256(Buffer.from('abc')),base64:Buffer.from('abc').toString('base64')},
      {path:'assets/bin.dat',size:3,sha256:sha256(Buffer.from([0,255,1])),base64:Buffer.from([0,255,1]).toString('base64')},
    ];
    const hash=sha256(canonicalJson(files.map(({path,size,sha256})=>({path,size,sha256})).sort((a,b)=>a.path<b.path?-1:1)));
    const copied=receiveWorkerSnapshot(root,files,hash);
    assert.equal(fs.readFileSync(path.join(copied.directory,'src/主程序.txt'),'utf8'),'abc');
    assert.deepEqual(fs.readFileSync(path.join(copied.directory,'assets/bin.dat')),Buffer.from([0,255,1]));
    const before=fs.readdirSync(root);
    assert.throws(()=>receiveWorkerSnapshot(root,files,'0'.repeat(64)),/MANIFEST_MISMATCH/);
    assert.throws(()=>receiveWorkerSnapshot(root,[{...files[0],path:'../escape'}],hash),/PATH_INVALID/);
    assert.throws(()=>receiveWorkerSnapshot(root,[files[0],{...files[0],path:'SRC/主程序.TXT'}],hash),/DUPLICATE_PATH/);
    assert.throws(()=>receiveWorkerSnapshot(root,[files[0],{...files[1],path:'SRC/other.dat'}],hash),/CASE_CONFLICT/);
    assert.throws(()=>receiveWorkerSnapshot(root,[{...files[0],base64:'AAAA'}],hash),/HASH_MISMATCH/);
    assert.throws(()=>receiveWorkerSnapshot(root,[{...files[0],path:'a'},{...files[1],path:'a/b'}],hash),/PATH_CONFLICT/);
    assert.deepEqual(fs.readdirSync(root),before,'invalid bundles must create no receiving directory');
    const linked=path.join(root,'linked');
    fs.symlinkSync(copied.directory,linked,process.platform==='win32'?'junction':'dir');
    assert.throws(()=>receiveWorkerSnapshot(linked,files,hash),/ROOT_INVALID/);
  } finally {
    fs.rmSync(root,{recursive:true});
  }
});
