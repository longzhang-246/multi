import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { collectReviewEvidence } from '../src/core/review-evidence-collector';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

function fixture(): { root: string; base: string; head: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'q003-r3-evidence-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"evidence-fixture","version":"1.0.0","private":true}\n');
  fs.writeFileSync(path.join(root, 'src', 'math.js'), 'exports.add = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(root, 'tests', 'math.test.js'), "const test=require('node:test');const assert=require('node:assert/strict');const {add}=require('../src/math');test('add',()=>assert.equal(add(1,2),3));\n");
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'evidence']);
  git(root, ['config', 'user.email', 'evidence@local']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'base']);
  const base = git(root, ['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(root, 'src', 'math.js'), 'exports.add = (a, b) => a + b;\nexports.sub = (a, b) => a - b;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'change']);
  return { root, base, head: git(root, ['rev-parse', 'HEAD']) };
}

const node = process.execPath;
const testCommand = { file: node, args: ['--test', 'tests/math.test.js'] };
const buildCommand = { file: node, args: ['-e', "console.log('build-ok')"] };

test('collector records real git/diff/files/test/build evidence', () => {
  const { root, base, head } = fixture();
  try {
    const packet = collectReviewEvidence({
      taskId: 'task-1', repositoryId: 'repo-1', reviewId: 'review-1', repositoryPath: root,
      requirement: 'add subtraction', acceptance: 'node --test tests/math.test.js',
      testCommand, buildCommand, baseRef: 'HEAD~1',
    });
    assert.equal(packet.commitHash, head);
    assert.equal(packet.changedFiles.includes('src/math.js'), true);
    assert.equal(packet.testFiles.includes('tests/math.test.js'), true);
    assert.equal(packet.testExitCode, 0);
    assert.match(packet.testOutput, /pass 1|# pass 1/);
    assert.equal(packet.buildStatus, 'passed');
    assert.equal(packet.evidence.some((item) => item.kind === 'git_diff'), true);
    assert.equal(packet.evidence.some((item) => item.kind === 'test_file' && item.path === 'tests/math.test.js'), true);
    assert.equal(packet.evidence.some((item) => item.kind === 'test_case' && item.testName === 'add'), true);
    assert.equal(packet.evidence.some((item) => item.kind === 'code_slice' && item.path === 'src/math.js' && item.startLine === 1 && item.endLine === 2), true);
    const slice = packet.evidence.find((item) => item.kind === 'code_slice' && item.path === 'src/math.js');
    assert.ok(slice?.sha256);
    assert.equal(slice?.commitHash, head);
    assert.notEqual(base, head);
    const ids = packet.evidence.map((item) => item.evidenceId);
    assert.equal(new Set(ids).size, ids.length);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('collector records a failing test exit code and output without pretending success', () => {
  const { root } = fixture();
  try {
    const packet = collectReviewEvidence({
      taskId: 'task-2', repositoryId: 'repo-2', reviewId: 'review-2', repositoryPath: root,
      requirement: 'failure evidence', acceptance: 'must fail', baseRef: 'HEAD~1',
      testCommand: { file: node, args: ['-e', "console.log('expected-failure'); process.exit(3)"] },
    });
    assert.equal(packet.testExitCode, 3);
    assert.match(packet.testOutput, /expected-failure/);
    assert.equal(packet.evidence.find((item) => item.kind === 'test_output')?.exitCode, 3);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('collector rejects non-repository and escaping paths', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'q003-r3-notrepo-'));
  try {
    assert.throws(() => collectReviewEvidence({
      taskId: 't', repositoryId: 'r', reviewId: 'v', repositoryPath: dir,
      requirement: 'x', acceptance: 'x', testCommand,
    }), /Git worktree|repository/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const { root } = fixture();
  try {
    assert.throws(() => collectReviewEvidence({
      taskId: 't', repositoryId: 'r', reviewId: 'v', repositoryPath: root,
      requirement: 'x', acceptance: 'x', testCommand, baseRef: 'HEAD~1',
      testFiles: ['../outside.test.js'],
    }), /escapes repository/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('evidence ids are deterministic for identical git/evidence inputs', () => {
  const { root } = fixture();
  try {
    const input = {
      taskId: 'task-id', repositoryId: 'repo-id', reviewId: 'review-id', repositoryPath: root,
      requirement: 'same', acceptance: 'same', testCommand, baseRef: 'HEAD~1',
    };
    const first = collectReviewEvidence(input);
    const second = collectReviewEvidence(input);
    const firstIds = first.evidence.filter((item) => item.kind !== 'test_output' && item.kind !== 'build_output').map((item) => item.evidenceId).sort();
    const secondIds = second.evidence.filter((item) => item.kind !== 'test_output' && item.kind !== 'build_output').map((item) => item.evidenceId).sort();
    assert.deepEqual(firstIds, secondIds);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('HEAD changes invalidate code-slice evidence ids', () => {
  const { root } = fixture();
  try {
    const before = collectReviewEvidence({ taskId: 't', repositoryId: 'r', reviewId: 'v', repositoryPath: root, requirement: 'x', acceptance: 'x', testCommand, baseRef: 'HEAD~1' });
    fs.writeFileSync(path.join(root, 'src', 'math.js'), 'exports.add = (a, b) => a + b;\nexports.mul = (a, b) => a * b;\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'change-2']);
    const after = collectReviewEvidence({ taskId: 't', repositoryId: 'r', reviewId: 'v', repositoryPath: root, requirement: 'x', acceptance: 'x', testCommand, baseRef: 'HEAD~1' });
    const beforeSlice = before.evidence.find((item) => item.kind === 'code_slice' && item.path === 'src/math.js');
    const afterSlice = after.evidence.find((item) => item.kind === 'code_slice' && item.path === 'src/math.js');
    assert.notEqual(before.commitHash, after.commitHash);
    assert.notEqual(beforeSlice?.evidenceId, afterSlice?.evidenceId);
    assert.notEqual(beforeSlice?.sha256, afterSlice?.sha256);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
