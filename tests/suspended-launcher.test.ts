import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runProcess } from '../src/core/exec';
import { findSuspendedLauncher } from '../src/core/exec';

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

test('SuspendedLauncher 存在，普通命令输出/退出码正常且标记 supervised', async () => {
  const launcher = findSuspendedLauncher();
  assert.ok(launcher, 'SuspendedLauncher.exe 不存在');
  const result = await runProcess(
    { file: process.execPath, args: ['-e', "console.log('LAUNCHER_OK')"], display: 'node launcher smoke' },
    { cwd: process.cwd(), timeoutMs: 10000, enforceAllowlist: false },
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.supervised, true);
  assert.match(result.stdout, /LAUNCHER_OK/);
});

test('SuspendedLauncher 超时后清理子进程/后代，不留下孤儿', async () => {
  const result = await runProcess(
    {
      file: process.execPath,
      args: ['-e', "const {spawn}=require('child_process'); const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); console.log('CHILD='+c.pid); setInterval(()=>{},1000);"],
      display: 'node launcher tree timeout',
    },
    { cwd: process.cwd(), timeoutMs: 1200, enforceAllowlist: false },
  );
  assert.equal(result.timedOut, true);
  const childPid = Number((result.stdout.match(/CHILD=(\d+)/) || [])[1]);
  assert.ok(childPid > 0, result.stdout);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(alive(childPid), false, `grandchild ${childPid} survived launcher timeout`);
});

