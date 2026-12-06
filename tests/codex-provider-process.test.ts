import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { runProcess } from '../src/core/exec';

test('Codex CLI protocol harness: real OS process cwd/args/stdout/stderr/exit/timeout/abort', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-codex-protocol-'));
  const script = path.join(dir, 'protocol.js');
  fs.writeFileSync(script, "process.stderr.write('protocol-stderr\\n'); process.stdout.write(JSON.stringify({cwd:process.cwd(),args:process.argv.slice(2)})+'\\n');");
  try {
    const result = await runProcess({ file: process.execPath, args: [script, 'exec', '--json'], display: 'node protocol' }, { cwd: dir, timeoutMs: 5000, enforceAllowlist: false });
    assert.equal(result.exitCode, 0);
    assert.equal(result.timedOut, false);
    assert.equal(result.aborted, false);
    assert.equal(result.supervised, true);
    assert.match(result.stdout, /"exec","--json"/);
    assert.match(result.stderr, /protocol-stderr/);
    assert.equal(JSON.parse(result.stdout).cwd, dir);
    const controller = new AbortController();
    const aborted = runProcess({ file: process.execPath, args: ['-e', 'setTimeout(()=>{},10000)'], display: 'node abort' }, { cwd: dir, timeoutMs: 5000, signal: controller.signal, enforceAllowlist: false });
    setTimeout(() => controller.abort(), 100);
    const abortResult = await aborted;
    assert.equal(abortResult.aborted, true);
    assert.equal(abortResult.timedOut, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
