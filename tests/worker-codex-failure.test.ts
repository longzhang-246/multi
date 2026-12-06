import assert from 'node:assert/strict';
import test from 'node:test';
import { codexFailureArtifact, executeFile } from '../src/worker/codex-fixture-runner';

test('Codex failure artifact is bounded and preserves exit/output diagnostics', () => {
  const artifact = codexFailureArtifact({
    code: 1,
    signal: 'SIGTERM',
    killed: true,
    stdout: 'x'.repeat(20000),
    stderr: 'y'.repeat(20000) + '\nERROR: authentication required',
    message: 'codex exec failed',
  });
  assert.ok(artifact.length <= 16384);
  const payload = JSON.parse(artifact.toString('utf8'));
  assert.equal(payload.stage, 'CODEX_FIXTURE_FAILED');
  assert.equal(payload.exitCode, 1);
  assert.equal(payload.signal, 'SIGTERM');
  assert.equal(payload.killed, true);
  assert.match(payload.stderr, /authentication required/);
  assert.match(payload.message, /codex exec failed/);
});

test('Codex failure artifact defaults to exit code 1 and never reports success', () => {
  const payload = JSON.parse(codexFailureArtifact(new Error('spawn failed')).toString('utf8'));
  assert.equal(payload.exitCode, 1);
  assert.equal(payload.signal, null);
  assert.equal(payload.killed, false);
  assert.match(payload.message, /spawn failed/);
});

test('Codex child stdin is closed, so a stdin-reading process cannot hang', async () => {
  const started = Date.now();
  await executeFile(process.execPath, ['-e', 'process.stdin.resume()'], { timeout: 2000 });
  assert.ok(Date.now() - started < 1500);
});
