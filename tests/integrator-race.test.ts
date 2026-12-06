import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { ProjectLogStore } from '../src/core/project-log';
import { LogConsistencyGuard, hashWorkingFiles, hashGitFiles, sha256Buffer } from '../src/core/log-consistency';

function probe(dir: string, key: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(process.cwd(), 'scripts', 'claim-probe.js'), dir, key], { stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk.toString(); });
    child.on('exit', (code) => code === 0 ? resolve(output) : reject(new Error(`probe exit ${code}`)));
  });
}

test('R21：两个真实进程并发 claim，只允许一个成功', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claim-race-'));
  const outputs = await Promise.all([probe(dir, 'p:plan'), probe(dir, 'p:plan')]);
  const results = outputs.map((text) => JSON.parse(text) as { claimed: boolean });
  assert.equal(results.filter((item) => item.claimed).length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R21：文件哈希不一致进入 RECONCILIATION_REQUIRED', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hash-'));
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'hash-repo-'));
  execFileSync('git', ['init'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 't@e.com'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 't'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-m', 'one'], { cwd: repo });
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const hashes = hashWorkingFiles(repo, ['a.txt']);
  const guard = new LogConsistencyGuard(new ProjectLogStore(dir, 'p'), dir);
  guard.persistCritical('t1', { type: 'task.completed', data: { commit, fileHashes: hashes } });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'two', 'utf8');
  const result = guard.reconcile({ taskId: 't1', expectedCommit: commit, worktreePath: repo, expectedFiles: ['a.txt'], expectedFileHashes: hashes });
  assert.equal(result.truth, 'RECONCILIATION_REQUIRED');
  assert.notEqual(sha256Buffer(Buffer.from('one')), sha256Buffer(Buffer.from('two')));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(repo, { recursive: true, force: true });
});

test('R21：Git blob 哈希与工作区哈希一致时通过', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'hash-repo-'));
  execFileSync('git', ['init'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 't@e.com'], { cwd: repo });
  execFileSync('git', ['config', 'user.name', 't'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one', 'utf8');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['commit', '-m', 'one'], { cwd: repo });
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  assert.deepEqual(hashGitFiles(repo, commit, ['a.txt']), hashWorkingFiles(repo, ['a.txt']));
  fs.rmSync(repo, { recursive: true, force: true });
});
