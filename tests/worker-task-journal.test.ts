import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { WorkerTaskOffer } from '../src/core/multi3/worker-task-queue';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';
import { NodeTaskJournal } from '../src/worker/task-journal';

test('node task journal preserves uncertain runs, original evidence, and prevents repeated execution', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'m3-task-journal-'));
  const grant={projectId:'p',taskId:'t',runId:'run-1',agentId:'a',planVersion:'pv',approvalId:'approval',nodeId:'n',
    fencingToken:'1',snapshotSha256:'a'.repeat(64),allowedPaths:['src/**'],network:'deny' as const,
    budgetCents:0,timeoutMs:1000,executable:'node',args:['--test']};
  const offer:WorkerTaskOffer={grant,grantHash:sha256(canonicalJson(grant)),transferSha256:'b'.repeat(64),totalBytes:2,totalChunks:1};
  try {
    const journal=new NodeTaskJournal(root,offer);
    assert.throws(()=>journal.assertMayStart(),/REPLAY_OR_UNCERTAIN/);
    journal.record('RECEIVED',{snapshot:'verified'});
    journal.assertMayStart();
    journal.record('STARTING',{jobObjectId:'recorded-before-spawn'});
    const restarted=new NodeTaskJournal(root,offer);
    assert.equal(restarted.phase,'STARTING');
    assert.throws(()=>restarted.assertMayStart(),/REPLAY_OR_UNCERTAIN/);
    assert.throws(()=>restarted.record('STARTING',{}),/TRANSITION_DENIED/);
    const changedGrant={...grant,projectId:'other'};
    assert.throws(()=>new NodeTaskJournal(root,{...offer,grant:changedGrant,grantHash:sha256(canonicalJson(changedGrant))}),/BINDING_OR_CHAIN/);
    journal.record('FINISHED',{exitCode:1,stdoutSha256:sha256('actual failure')});
    journal.record('RETURNED',{receiptSha256:'c'.repeat(64)});
    assert.equal(new NodeTaskJournal(root,offer).phase,'RETURNED');
    assert.throws(()=>journal.record('RECEIVED',{}),/TRANSITION_DENIED/);
    const filename=path.join(journal.directory,'execution.jsonl');
    fs.appendFileSync(filename,'{"partial":');
    const failedBytes=fs.readFileSync(filename);
    assert.throws(()=>new NodeTaskJournal(root,offer),/INTERRUPTED_REQUIRES_REVIEW/);
    assert.deepEqual(fs.readFileSync(filename),failedBytes,'recovery must retain the incomplete evidence');
    const linked=path.join(root,'linked');
    fs.symlinkSync(journal.directory,linked,process.platform==='win32'?'junction':'dir');
    assert.throws(()=>new NodeTaskJournal(linked,offer),/DIRECTORY_INVALID/);
  } finally {fs.rmSync(root,{recursive:true});}
});
