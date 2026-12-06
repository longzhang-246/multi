import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runApprovedJob } from '../src/worker/job-runner';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';

test('a finished job resumes only its artifact upload after a failed return', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-job-resume-'));
  const taskRoot = path.join(root, 'tasks');
  const nativeRoot = path.join(root, 'native');
  fs.mkdirSync(taskRoot); fs.mkdirSync(nativeRoot);
  fs.copyFileSync(path.resolve('dist/native/auto-runner-launcher.exe'), path.join(nativeRoot, 'auto-runner-launcher.exe'));
  const content = Buffer.from('x\n');
  const file = { path: 'src/run.js', size: Buffer.byteLength("require('fs').writeFileSync('out.txt','x'.repeat(20000))"), sha256: sha256(Buffer.from("require('fs').writeFileSync('out.txt','x'.repeat(20000))")), base64: Buffer.from("require('fs').writeFileSync('out.txt','x'.repeat(20000))").toString('base64') };
  const snapshotSha256 = sha256(canonicalJson([{ path: file.path, size: file.size, sha256: file.sha256 }]));
  const grant: any = {
    operation: 'execute', projectId: 'p', taskId: 't', runId: 'run-resume', agentId: 'a', planVersion: 'v',
    approvalId: 'approval', nodeId: 'node', fencingToken: '1', snapshotSha256,
    allowedPaths: ['out.txt'], network: 'deny', budgetCents: 0, timeoutMs: 60000,
    executable: process.execPath, args: ['src/run.js'],
  };
  const offer = { grant, grantHash: sha256(canonicalJson(grant)), transferSha256: sha256(Buffer.from('transfer')), totalBytes: file.size, totalChunks: 1 };
  let runs = 0;
  const client = (failUpload: boolean) => ({
    async verifyAuthorization() {}, async receiveSnapshot() { return [file]; }, async acknowledgeSnapshot() { return sha256('snapshot'); },
    async start() { runs += 1; }, async reportJobProgress() {}, async cancelRequested() { return false; },
    async reportResult() { return sha256('receipt'); },
    async uploadArtifact() { if (failUpload) throw new Error('UPLOAD_FAILED'); },
  });
  try {
    await assert.rejects(() => runApprovedJob(client(true) as any, offer, taskRoot, nativeRoot), /UPLOAD_FAILED/);
    assert.equal(runs, 1);
    await runApprovedJob(client(false) as any, offer, taskRoot, nativeRoot);
    assert.equal(runs, 1, 'resume must not execute the job again');
    assert.equal(fs.existsSync(path.join(taskRoot, 'run-resume', 'artifact.bin')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
