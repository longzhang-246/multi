import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runApprovedJob } from '../src/worker/job-runner';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';

async function run(projectFiles: Record<string, string>, executable: string, args: string[], runId: string, timeoutMs = 60000): Promise<any> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-job-run-'));
  const taskRoot = path.join(root, 'tasks');
  const nativeRoot = path.join(root, 'native');
  fs.mkdirSync(taskRoot); fs.mkdirSync(nativeRoot);
  fs.copyFileSync(path.resolve('dist/native/auto-runner-launcher.exe'), path.join(nativeRoot, 'auto-runner-launcher.exe'));
  const files = Object.entries(projectFiles).map(([name, text]) => {
    const bytes = Buffer.from(text);
    return { path: name, size: bytes.length, sha256: sha256(bytes), base64: bytes.toString('base64') };
  });
  const snapshotSha256 = sha256(canonicalJson(files.map((file) => ({ path: file.path, size: file.size, sha256: file.sha256 }))));
  const grant: any = {
    operation: 'execute', projectId: 'p', taskId: 't', runId, agentId: 'a', planVersion: 'v',
    approvalId: 'approval', nodeId: 'node', fencingToken: '1', snapshotSha256,
    allowedPaths: ['coverage', 'dist', 'build'], network: 'deny', budgetCents: 0, timeoutMs,
    executable, args,
  };
  const offer = { grant, grantHash: sha256(canonicalJson(grant)), transferSha256: sha256(Buffer.from('transfer')), totalBytes: files.reduce((sum, file) => sum + file.size, 0), totalChunks: 1 };
  let reported: any = null;
  let uploaded: Buffer | null = null;
  const client: any = {
    async verifyAuthorization() {}, async receiveSnapshot() { return files; }, async acknowledgeSnapshot() { return sha256('snapshot'); },
    async start() {}, async reportJobProgress() {}, async uploadArtifact(_r: any, bytes: Buffer) { uploaded = bytes; },
    async reportResult(result: any) { reported = result; return sha256('receipt'); }, async cancelRequested() { return false; },
  };
  try { await runApprovedJob(client, offer, taskRoot, nativeRoot); return { reported, uploaded }; }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('node job runs npm test and node entrypoint successfully', async () => {
  const testResult = await run({ 'package.json': JSON.stringify({ name: 'job-test', scripts: { test: 'node -e "process.exit(0)"' } }) }, 'npm.cmd', ['test'], 'run-test');
  assert.equal(testResult?.reported?.exitCode, 0);
  const runResult = await run({ 'dist/index.js': 'console.log("run-ok")\n' }, process.execPath, ['dist/index.js'], 'run-node');
  assert.equal(runResult?.reported?.exitCode, 0);
});

test('node job produces a Windows EXE with pyinstaller', async () => {
  const result = await run({ 'src/main.py': 'print("exe-ok")\n' }, 'pyinstaller.exe', ['--noconfirm', '--clean', '--onefile', '--specpath', 'build', 'src/main.py'], 'run-exe');
  assert.equal(result?.reported?.exitCode, 0);
  assert.ok(result?.uploaded && result.uploaded.length > 16384, 'EXE artifact must be returned');
});

test('node job rejects writes outside declared paths', async () => {
  const result = await run({ 'src/run.js': "require('fs').writeFileSync('outside.txt','x')\n" }, process.execPath, ['src/run.js'], 'run-outside');
  assert.equal(result?.reported?.exitCode, 1);
  assert.match(result.uploaded.toString('utf8'), /OUTSIDE_DECLARED_PATHS|outside\.txt/);
});

test('node job times out and records exit 124', async () => {
  const result = await run({ 'src/run.js': 'setTimeout(()=>{},10000)\n' }, process.execPath, ['src/run.js'], 'run-timeout', 1000);
  assert.equal(result?.reported?.exitCode, 124);
  assert.match(result.uploaded.toString('utf8'), /124|TIMEOUT|COMMAND_TIMEOUT/);
});

test('node job caps oversized stdout before returning evidence', async () => {
  const result = await run({ 'src/run.js': "process.stdout.write('x'.repeat(2000000))\n" }, process.execPath, ['src/run.js'], 'run-output');
  assert.equal(result?.reported?.exitCode, 0);
  assert.ok(result.uploaded.length < 200000, 'artifact must remain bounded');
});
