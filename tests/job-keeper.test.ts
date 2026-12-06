import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { JobKeeperClient } from '../src/core/supervisor/job-keeper';

test('job keeper assigns a child and kills the job tree', async () => {
  const keeper = await JobKeeperClient.start();
  const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{},30000)'], { stdio: 'ignore', windowsHide: true });
  try {
    assert.ok(child.pid);
    await keeper.assign(child.pid!);
    assert.equal(await keeper.contains(child.pid!), true);
    assert.ok((await keeper.listPids()).includes(child.pid!));
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    await keeper.kill();
    await exited;
    assert.notEqual(child.exitCode, 0);
  } finally {
    if (child.exitCode === null) child.kill();
    await keeper.close();
  }
});
