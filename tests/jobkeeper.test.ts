import './os-heavy-guard';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { JobKeeperClient } from '../src/core/supervisor/job-keeper';
import { runProcess } from '../src/core/exec';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('JobKeeper 捕获 assign 之后派生的后代进程', async () => {
  const keeper = await JobKeeperClient.start();
  const script = "const {spawn}=require('child_process'); setTimeout(()=>{const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)']); console.log('GRAND='+c.pid);},500); setInterval(()=>{},1000);";
  const child = spawn(process.execPath, ['-e', script], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  child.stdout.on('data', (data) => {
    stdout += data;
  });
  await keeper.assign(child.pid as number);
  await delay(1200);
  const grand = Number((stdout.match(/GRAND=(\d+)/) || [])[1]);
  assert.ok(grand > 0, 'grandchild pid not observed');
  assert.equal(await keeper.contains(child.pid as number), true);
  assert.equal(await keeper.contains(grand), true);
  const pids = await keeper.listPids();
  assert.ok(pids.includes(child.pid as number));
  assert.ok(pids.includes(grand));

  await keeper.kill();
  await delay(400);
  assert.equal(alive(child.pid as number), false);
  assert.equal(alive(grand), false);
  await keeper.close();
});

test('父进程异常退出时 JobKeeper 关闭 Job 并清理后代', async () => {
  const script = [
    "const {spawn}=require('node:child_process');",
    "const path=require('node:path');",
    "const {JobKeeperClient}=require('./dist/src/core/supervisor/job-keeper');",
    "(async()=>{",
    " const k=await JobKeeperClient.start();",
    " const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true});",
    " await k.assign(c.pid);",
    " console.log(JSON.stringify({grand:c.pid,keeper:k.keeperPid}));",
    " process.exit(0);",
    "})().catch(e=>{console.error(e);process.exit(1)});",
  ].join('');
  const parent = spawn(process.execPath, ['-e', script], {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  parent.stdout.on('data', (data) => {
    stdout += data;
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('crash parent timeout')), 10000);
    parent.on('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  const match = stdout.match(/\{"grand":(\d+),"keeper":(\d+)\}/);
  assert.ok(match, `no child metadata: ${stdout}`);
  const grand = Number(match[1]);
  await delay(1200);
  assert.equal(alive(grand), false, 'grandchild escaped after parent crash');
});

test('runProcess 在未证明 OS 隔离前 fail-closed，不启动宿主进程', async () => {
  const result = await runProcess(
    {
      file: process.execPath,
      args: ['tests/fixtures/spawn-child.js'],
      display: 'node supervised test',
    },
    { cwd: process.cwd(), timeoutMs: 5000 },
  );
  assert.equal(result.exitCode, 126);
  assert.equal(result.supervised, false);
  assert.match(result.stderr, /EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION/);
});
