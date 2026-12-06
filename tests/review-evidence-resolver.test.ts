import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { collectReviewEvidence } from '../src/core/review-evidence-collector';
import { computeEvidenceId } from '../src/core/review-evidence-types';
import { ReviewEvidenceContext, assertEvidenceValid, resolveReviewEvidence } from '../src/core/review-evidence-resolver';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

function fixture(): { root: string; base: string; head: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'q003-r3-resolver-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"resolver-fixture","version":"1.0.0","private":true}\n');
  fs.writeFileSync(path.join(root, 'src', 'math.js'), 'exports.add = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(root, 'tests', 'math.test.js'), "const test=require('node:test');const assert=require('node:assert/strict');const {add}=require('../src/math');test('add',()=>assert.equal(add(1,2),3));\n");
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'resolver']);
  git(root, ['config', 'user.email', 'resolver@local']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'base']);
  const base = git(root, ['rev-parse', 'HEAD']);
  fs.writeFileSync(path.join(root, 'src', 'math.js'), 'exports.add = (a, b) => a + b;\nexports.sub = (a, b) => a - b;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'change']);
  return { root, base, head: git(root, ['rev-parse', 'HEAD']) };
}

function packetFor(root: string) {
  return collectReviewEvidence({
    taskId: 'task-r3', repositoryId: 'repo-r3', reviewId: 'review-r3', repositoryPath: root,
    requirement: 'add subtraction', acceptance: 'node --test tests/math.test.js',
    testCommand: { file: process.execPath, args: ['--test', 'tests/math.test.js'] },
    buildCommand: { file: process.execPath, args: ['-e', "console.log('build-ok')"] },
    baseRef: 'HEAD~1',
  });
}

function contextFor(packet: ReturnType<typeof packetFor>): ReviewEvidenceContext {
  return {
    taskId: packet.taskId, repositoryId: packet.repositoryId, reviewId: packet.reviewId,
    gitHead: packet.commitHash, repositoryPath: packet.repositoryPath,
  };
}

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)); }

test('resolver accepts a genuine collector packet and test-case evidence', () => {
  const { root } = fixture();
  try {
    const packet = packetFor(root);
    const resolution = resolveReviewEvidence(packet, contextFor(packet));
    assert.equal(resolution.valid, true, JSON.stringify(resolution.errors));
    assert.ok(packet.evidence.some((item) => item.kind === 'test_case' && item.testName === 'add'));
    assert.equal(resolution.checkedEvidenceIds.length, packet.evidence.length);
    assert.doesNotThrow(() => assertEvidenceValid(resolution));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('resolver rejects forged evidence id and unknown references', () => {
  const { root } = fixture();
  try {
    const packet = packetFor(root);
    packet.evidence[0].evidenceId = 'ev_forged';
    let resolution = resolveReviewEvidence(packet, contextFor(packet));
    assert.equal(resolution.valid, false);
    assert.ok(resolution.errors.some((error) => error.code === 'FORGED_EVIDENCE_ID' || error.code === 'UNKNOWN_EVIDENCE'));
    resolution = resolveReviewEvidence(packet, contextFor(packet), ['ev_does_not_exist']);
    assert.equal(resolution.valid, false);
    assert.ok(resolution.errors.some((error) => error.code === 'UNKNOWN_EVIDENCE'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('resolver rejects wrong line range with a recomputed genuine id', () => {
  const { root } = fixture();
  try {
    const packet = packetFor(root);
    const slice = packet.evidence.find((item) => item.kind === 'code_slice' && item.path === 'src/math.js')!;
    slice.startLine = 99;
    slice.endLine = 99;
    slice.evidenceId = computeEvidenceId({
      kind: slice.kind, taskId: slice.taskId, repositoryId: slice.repositoryId, reviewId: slice.reviewId,
      commitHash: slice.commitHash, path: slice.path, startLine: slice.startLine, endLine: slice.endLine,
      contentHash: slice.sha256, testName: slice.testName, exitCode: slice.exitCode,
    });
    const resolution = resolveReviewEvidence(packet, contextFor(packet));
    assert.equal(resolution.valid, false);
    assert.ok(resolution.errors.some((error) => error.code === 'LINE_RANGE_INVALID'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('file changed after collection invalidates slice and file hash', () => {
  const { root } = fixture();
  try {
    const packet = packetFor(root);
    fs.appendFileSync(path.join(root, 'src', 'math.js'), 'exports.div = (a, b) => a / b;\n');
    const resolution = resolveReviewEvidence(packet, contextFor(packet));
    assert.equal(resolution.valid, false);
    assert.ok(resolution.errors.some((error) => ['CONTENT_HASH_MISMATCH', 'FILE_HASH_MISMATCH'].includes(error.code)));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('HEAD change invalidates old evidence', () => {
  const { root } = fixture();
  try {
    const packet = packetFor(root);
    fs.writeFileSync(path.join(root, 'src', 'math.js'), 'exports.add = (a, b) => a + b;\nexports.mul = (a, b) => a * b;\n');
    git(root, ['add', '-A']);
    git(root, ['commit', '-qm', 'head-change']);
    const resolution = resolveReviewEvidence(packet, contextFor(packet));
    assert.equal(resolution.valid, false);
    assert.ok(resolution.errors.some((error) => error.code === 'STALE_HEAD'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('cross repository, task and review references are rejected', () => {
  const first = fixture();
  const second = fixture();
  try {
    const packet = packetFor(first.root);
    let resolution = resolveReviewEvidence(packet, { ...contextFor(packet), repositoryPath: second.root });
    assert.equal(resolution.valid, false);
    assert.ok(resolution.errors.some((error) => error.code === 'REPOSITORY_MISMATCH'));
    resolution = resolveReviewEvidence(packet, { ...contextFor(packet), taskId: 'other-task' });
    assert.ok(resolution.errors.some((error) => error.code === 'TASK_MISMATCH'));
    resolution = resolveReviewEvidence(packet, { ...contextFor(packet), reviewId: 'other-review' });
    assert.ok(resolution.errors.some((error) => error.code === 'REVIEW_MISMATCH'));
    // A foreign repository/task evidence id cannot be mixed into this review.
    resolution = resolveReviewEvidence(packet, contextFor(packet), ['ev_cross_repo_foreign']);
    assert.ok(resolution.errors.some((error) => error.code === 'UNKNOWN_EVIDENCE'));
  } finally {
    fs.rmSync(first.root, { recursive: true, force: true });
    fs.rmSync(second.root, { recursive: true, force: true });
  }
});

test('wrong test name and tampered test exit code are rejected', () => {
  const { root } = fixture();
  try {
    const packet = packetFor(root);
    const testCase = packet.evidence.find((item) => item.kind === 'test_case')!;
    testCase.testName = 'not-a-real-test';
    testCase.sha256 = '00'.repeat(32);
    testCase.evidenceId = computeEvidenceId({
      kind: testCase.kind, taskId: testCase.taskId, repositoryId: testCase.repositoryId, reviewId: testCase.reviewId,
      commitHash: testCase.commitHash, path: testCase.path, startLine: testCase.startLine, endLine: testCase.endLine,
      contentHash: testCase.sha256, testName: testCase.testName, exitCode: testCase.exitCode,
    });
    let resolution = resolveReviewEvidence(packet, contextFor(packet));
    assert.ok(resolution.errors.some((error) => error.code === 'TEST_NAME_NOT_FOUND' || error.code === 'CONTENT_HASH_MISMATCH'));

    const packet2 = packetFor(root);
    packet2.testExitCode = 1;
    const resolution2 = resolveReviewEvidence(packet2, contextFor(packet2));
    assert.ok(resolution2.errors.some((error) => error.code === 'TEST_OUTPUT_MISMATCH' || error.code === 'TEST_EXIT_CODE_MISMATCH'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('expired evidence packet and cross-task record are rejected', () => {
  const { root } = fixture();
  try {
    const packet = packetFor(root);
    packet.createdAt = new Date(Date.now() - 60_000).toISOString();
    const context = { ...contextFor(packet), maxAgeMs: 1000 };
    const resolution = resolveReviewEvidence(packet, context);
    assert.equal(resolution.valid, false);
    assert.ok(resolution.errors.some((error) => error.code === 'STALE_AGE'));

    const packet2 = packetFor(root);
    packet2.evidence[0].taskId = 'foreign-task';
    packet2.evidence[0].evidenceId = computeEvidenceId({
      kind: packet2.evidence[0].kind, taskId: packet2.evidence[0].taskId, repositoryId: packet2.evidence[0].repositoryId,
      reviewId: packet2.evidence[0].reviewId, commitHash: packet2.evidence[0].commitHash, path: packet2.evidence[0].path,
      startLine: packet2.evidence[0].startLine, endLine: packet2.evidence[0].endLine, contentHash: packet2.evidence[0].sha256,
      testName: packet2.evidence[0].testName, exitCode: packet2.evidence[0].exitCode,
    });
    const resolution2 = resolveReviewEvidence(packet2, contextFor(packet2));
    assert.ok(resolution2.errors.some((error) => error.code === 'TASK_MISMATCH'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
