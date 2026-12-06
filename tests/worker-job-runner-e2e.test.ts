import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runApprovedJob } from '../src/worker/job-runner';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';

test('approved job runs inside the node copy, writes only declared paths, and returns evidence', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-approved-job-'));
  const taskRoot = path.join(root, 'tasks');
  const nativeRoot = path.join(root, 'native');
  fs.mkdirSync(taskRoot);
  fs.mkdirSync(nativeRoot);
  fs.copyFileSync(path.resolve('dist/native/auto-runner-launcher.exe'), path.join(nativeRoot, 'auto-runner-launcher.exe'));
  const content = Buffer.from('before\n');
  const file = { path: 'out.txt', size: content.length, sha256: sha256(content), base64: content.toString('base64') };
  const manifest = [{ path: file.path, size: file.size, sha256: file.sha256 }];
  const snapshotSha256 = sha256(canonicalJson(manifest));
  const grant: any = {
    operation: 'execute', projectId: 'p', taskId: 't', runId: 'run-job', agentId: 'a', planVersion: 'v',
    approvalId: 'approval', nodeId: 'node', fencingToken: '1', snapshotSha256,
    allowedPaths: ['out.txt'], network: 'deny', budgetCents: 0, timeoutMs: 30000,
    executable: process.execPath,
    args: ['-e', "require('fs').writeFileSync('out.txt','after')"],
  };
  const offer = {
    grant, grantHash: sha256(canonicalJson(grant)),
    transferSha256: sha256(Buffer.from('transfer')), totalBytes: file.size, totalChunks: 1,
  };
  let reported: any = null;
  let uploaded: Buffer | null = null;
  const progress: string[] = [];
  const client: any = {
    async verifyAuthorization() {},
    async receiveSnapshot() { return [file]; },
    async acknowledgeSnapshot() { return sha256('snapshot'); },
    async start() {},
    async reportResult(result: any) { reported = result; return sha256('receipt'); },
    async uploadArtifact(_result: any, bytes: Buffer) { uploaded = bytes; },
    async reportJobProgress(_nodeId: string, _runId: string, stage: string) { progress.push(stage); },
  };
  try {
    const receipt = await runApprovedJob(client, offer, taskRoot, nativeRoot);
    assert.equal(receipt, sha256('receipt'));
    assert.equal(reported?.exitCode, 0);
    assert.deepEqual(progress, ['STARTING', 'RUNNING', 'FINISHED']);
    assert.equal(reported?.artifactSha256, sha256(uploaded!));
    const payload = JSON.parse(uploaded!.toString('utf8'));
    assert.deepEqual(payload.changed, ['out.txt']);
    assert.equal(payload.exitCode, 0);
    const copy = fs.readdirSync(path.join(taskRoot, 'run-job', 'copies'));
    assert.equal(copy.length, 1);
    assert.equal(fs.readFileSync(path.join(taskRoot, 'run-job', 'copies', copy[0], 'out.txt'), 'utf8'), 'after');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
