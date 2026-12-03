import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runPluginProcess } from '../../src/core/multi3/plugin-host';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-git-plugin-'));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: root, shell: false });
  execFileSync('git', ['config', 'user.name', 'plugin-test'], { cwd: root, shell: false });
  execFileSync('git', ['config', 'user.email', 'plugin@test'], { cwd: root, shell: false });
  fs.writeFileSync(path.join(root, 'a.txt'), 'hello');
  execFileSync('git', ['add', 'a.txt'], { cwd: root, shell: false });
  execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: root, shell: false });
  fs.writeFileSync(path.join(root, 'a.txt'), 'hello v2');
  const entry = path.resolve(__dirname, '../../../plugins/git-tool/index.js');
  const status = await runPluginProcess(entry, { root, op: 'status' }, 5000);
  assert.equal(status.ok, true); assert.match((status.output as any).output, /M a\.txt/);
  const branch = await runPluginProcess(entry, { root, op: 'branch-create', name: 'feature/test' }, 5000);
  assert.equal(branch.ok, true);
  await runPluginProcess(entry, { root, op: 'add', files: ['a.txt'] }, 5000);
  const commit = await runPluginProcess(entry, { root, op: 'commit', message: 'add a' }, 5000);
  assert.equal(commit.ok, true);
  const log = await runPluginProcess(entry, { root, op: 'log', limit: 5 }, 5000);
  assert.match((log.output as any).output, /add a/);
  const branches = await runPluginProcess(entry, { root, op: 'branch-list' }, 5000);
  assert.match((branches.output as any).output, /feature\/test/);
  const denied = await runPluginProcess(entry, { root, op: 'push' }, 5000);
  assert.equal(denied.ok, false); assert.match(denied.error || '', /GIT_OP_UNSUPPORTED/);
  console.log(JSON.stringify({ ok: true, status: (status.output as any).output, commit: true, branch: true, pushDenied: true }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
