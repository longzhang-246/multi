import test from 'node:test';
import assert from 'node:assert/strict';
import { runProcess } from '../src/core/exec';
import { assertHostExecutionDisabled, HOST_EXECUTION_DENIED } from '../src/core/external-execution-policy';
import { assertCommandAllowed, classifyCommand } from '../src/core/security';

test('execution boundary denies host processes and classifies commands', async () => {
  assert.throws(() => assertHostExecutionDisabled(), new RegExp(HOST_EXECUTION_DENIED));
  const result = await runProcess({ file: process.execPath, args: ['--version'] }, { cwd: process.cwd(), timeoutMs: 1000 });
  assert.equal(result.exitCode, 126);
  assert.match(result.stderr, /EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION/);

  const allowed = { file: process.execPath, args: ['--version'] };
  assert.doesNotThrow(() => assertCommandAllowed(allowed));
  assert.equal(classifyCommand(allowed).allowed, true);
  assert.equal(classifyCommand({ file: 'cmd.exe', args: ['/c', 'whoami'] }).allowed, false);
  assert.equal(classifyCommand({ file: 'node.exe', args: ['--eval', 'process.exit(0)'] }).allowed, false);
  assert.equal(classifyCommand({ file: process.execPath, args: ['x & whoami'] }).allowed, false);
});
