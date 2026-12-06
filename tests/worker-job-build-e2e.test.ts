import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runApprovedJob } from '../src/worker/job-runner';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';

test('node job resolves npm.cmd without a shell and produces a build artifact', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-job-build-'));
  const taskRoot = path.join(root, 'tasks');
  const nativeRoot = path.join(root, 'native');
  fs.mkdirSync(taskRoot);
  fs.mkdirSync(nativeRoot);
  fs.copyFileSync(path.resolve('dist/native/auto-runner-launcher.exe'), path.join(nativeRoot, 'auto-runner-launcher.exe'));
  const pkg = Buffer.from(JSON.stringify({ name: 'job-build', scripts: { build: "node -e \"require('fs').mkdirSync('dist',{recursive:true});require('fs').writeFileSync('dist/out.txt','built')\"" } }));
  const file = { path: 'package.json', size: pkg.length, sha256: sha256(pkg), base64: pkg.toString('base64') };
  const snapshotSha256 = sha256(canonicalJson([{ path: 'package.json', size: pkg.length, sha256: file.sha256 }]));
  const grant: any = {
    operation: 'execute', projectId: 'p', taskId: 't', runId: 'run-build', agentId: 'a', planVersion: 'v',
    approvalId: 'approval', nodeId: 'node', fencingToken: '1', snapshotSha256,
    allowedPaths: ['dist'], network: 'deny', budgetCents: 0, timeoutMs: 60000,
    executable: 'npm.cmd', args: ['run', 'build'],
  };
  const offer = { grant, grantHash: sha256(canonicalJson(grant)), transferSha256: sha256(Buffer.from('transfer')), totalBytes: pkg.length, totalChunks: 1 };
  let reported: any = null;
  let uploaded: Buffer | null = null;
  const client: any = {
    async verifyAuthorization() {}, async receiveSnapshot() { return [file]; },
    async acknowledgeSnapshot() { return sha256('snapshot'); }, async start() {},
    async reportJobProgress() {}, async uploadArtifact(_r: any, bytes: Buffer) { uploaded = bytes; },
    async reportResult(result: any) { reported = result; return sha256('receipt'); },
    async cancelRequested() { return false; },
  };
  try {
    await runApprovedJob(client, offer, taskRoot, nativeRoot);
    assert.equal(reported?.exitCode, 0);
    const payload = JSON.parse(uploaded!.toString('utf8'));
    assert.ok(payload.changed.includes('dist/out.txt'));
    const copies = fs.readdirSync(path.join(taskRoot, 'run-build', 'copies'));
    assert.equal(fs.readFileSync(path.join(taskRoot, 'run-build', 'copies', copies[0], 'dist/out.txt'), 'utf8'), 'built');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
