import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { collectReviewEvidence } from '../src/core/review-evidence-collector';
import { ReviewEvidenceContext } from '../src/core/review-evidence-resolver';
import {
  REVIEW_CHECKLIST,
  EvidenceReviewReport,
  buildEvidenceReviewPrompt,
  parseEvidenceReview,
  suggestApplicability,
  validateEvidenceReview,
} from '../src/core/review-l3';
import {
  CrossReviewResult,
  ReviewCall,
  ReviewRun,
  assertUtf8Prompt,
  buildCrossReviewPrompt,
  runCrossReview,
  runDualIndependentReviews,
} from '../src/core/review-l4';
import { evaluateProgrammaticGate } from '../src/core/review-l5';
import { attachEvidenceManifest, createEvidenceManifest, verifyEvidenceManifest } from '../src/core/review-evidence-manifest';
import { assessTestEvidence } from '../src/core/review-test-evidence';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true }).trim();
}

function fixture(emptyTest = false): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'q003-r3-l3-'));
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"l3-fixture","version":"1.0.0","private":true}\n');
  fs.writeFileSync(path.join(root, 'src', 'math.js'), 'exports.add = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(root, 'tests', 'math.test.js'), emptyTest ? '// No registered tests\n' : "const test=require('node:test');const assert=require('node:assert/strict');const {add}=require('../src/math');test('add',()=>assert.equal(add(1,2),3));\n");
  git(root, ['init', '-q', '-b', 'main']);
  git(root, ['config', 'user.name', 'l3']);
  git(root, ['config', 'user.email', 'l3@local']);
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'base']);
  fs.writeFileSync(path.join(root, 'src', 'math.js'), 'exports.add = (a, b) => a + b;\nexports.sub = (a, b) => a - b;\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-qm', 'change']);
  return root;
}

function setup(emptyTest = false) {
  const root = fixture(emptyTest);
  const packet = collectReviewEvidence({
    taskId: 'task-l3', repositoryId: 'repo-l3', reviewId: 'review-l3', repositoryPath: root,
    requirement: 'add subtraction', acceptance: 'node --test tests/math.test.js',
    testCommand: { file: process.execPath, args: ['--test', 'tests/math.test.js'] },
    baseRef: 'HEAD~1',
  });
  const context: ReviewEvidenceContext = {
    taskId: packet.taskId, repositoryId: packet.repositoryId, reviewId: packet.reviewId,
    gitHead: packet.commitHash, repositoryPath: packet.repositoryPath,
  };
  const suggestions = suggestApplicability(packet, 'add subtraction');
  return { root, packet, context, suggestions };
}

function makeReport(
  packet: ReturnType<typeof setup>['packet'],
  suggestions: ReturnType<typeof setup>['suggestions'],
  overrides: { item: string; status: 'PASS' | 'FAIL' | 'N/A' | 'UNKNOWN'; approved?: boolean }[] = [],
): EvidenceReviewReport {
  const map = new Map(overrides.map((item) => [item.item, item]));
  const codeId = packet.evidence.find((record) => record.kind === 'code_slice')!.evidenceId;
  const testId = packet.evidence.find((record) => record.kind === 'test_file')!.evidenceId;
  const asyncSuggestion = suggestions.find((item) => item.item === 'async_concurrency')!;
  return {
    schemaVersion: 3, gitHead: packet.commitHash,
    reviewer: { id: 'reviewer-a', provider: 'fake', model: 'fake-1' },
    approved: !overrides.some((item) => item.status === 'FAIL' || item.status === 'UNKNOWN'),
    issues: [], unknowns: [], confidence: 'high',
    checks: REVIEW_CHECKLIST.map((item) => {
      const override = map.get(item);
      if (item === 'async_concurrency' && asyncSuggestion.suggested === 'N/A') {
        return {
          item, applicable: false, status: 'N/A', evidenceIds: [],
          applicabilityEvidenceIds: asyncSuggestion.evidenceIds,
          issues: [], reasoning: 'program says synchronous',
        };
      }
      return {
        item, applicable: true, status: override?.status || 'PASS',
        evidenceIds: [item.includes('test') ? testId : codeId],
        applicabilityEvidenceIds: [],
        issues: override?.status === 'FAIL' ? ['confirmed defect'] : [],
        reasoning: 'verified against evidence',
      };
    }),
  };
}

function passCross(): CrossReviewResult {
  return { status: 'COMPLETED', prompt: '', raw: '{}', missedByFirst: [], falseApprove: [], falseReject: [], evidenceErrors: [], conflicts: [], notes: [] };
}

function failCross(): CrossReviewResult {
  return { ...passCross(), falseApprove: ['reviewer-a'] };
}

test('L3 accepts evidence-ID review and rejects program-invalid checks', () => {
  const { root, packet, context, suggestions } = setup();
  try {
    const report = makeReport(packet, suggestions);
    const validation = validateEvidenceReview(report, packet, context, suggestions);
    assert.equal(validation.admissible, true, JSON.stringify(validation.blockedReasons));
    assert.equal(validation.evidenceValid, true);

    const forged = makeReport(packet, suggestions);
    forged.checks.find((check) => check.item === 'shallow_copy')!.evidenceIds = ['ev_forged'];
    assert.equal(validateEvidenceReview(forged, packet, context, suggestions).admissible, false);

    const unknown = makeReport(packet, suggestions, [{ item: 'boundary_conditions', status: 'UNKNOWN' }]);
    const unknownValidation = validateEvidenceReview(unknown, packet, context, suggestions);
    assert.ok(unknownValidation.unknownChecks.includes('boundary_conditions'));

    const badNa = makeReport(packet, suggestions, [{ item: 'security', status: 'N/A' }]);
    assert.equal(validateEvidenceReview(badNa, packet, context, suggestions).admissible, false);

    const failed = makeReport(packet, suggestions, [{ item: 'partial_update', status: 'FAIL' }]);
    const failedValidation = validateEvidenceReview(failed, packet, context, suggestions);
    assert.ok(failedValidation.failedChecks.includes('partial_update'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L3 parser rejects empty/malformed/forbidden evidence reports', () => {
  assert.throws(() => parseEvidenceReview(''), /JSON/);
  assert.throws(() => parseEvidenceReview('{}'), /schemaVersion/);
  const { root, packet, suggestions } = setup();
  try {
    const report = makeReport(packet, suggestions);
    const bad = JSON.parse(JSON.stringify(report));
    bad.checks[0].path = 'src/math.js';
    assert.throws(() => parseEvidenceReview(JSON.stringify(bad)), /forbidden/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L4 builds independent Chinese prompts and does not leak one result into the other', async () => {
  const { root, packet, context, suggestions } = setup();
  const prompts: string[] = [];
  const valid = makeReport(packet, suggestions);
  const call: ReviewCall = async (prompt) => {
    prompts.push(prompt);
    assertUtf8Prompt(prompt);
    return { text: JSON.stringify(valid), provider: 'fake', model: 'fake-1' };
  };
  try {
    const dual = await runDualIndependentReviews(call, call, { requirement: 'add subtraction', packet, context, suggestions });
    assert.equal(dual.first.status, 'COMPLETED');
    assert.equal(dual.second.status, 'COMPLETED');
    assert.equal(prompts.length, 2);
    assert.equal(prompts[0], prompts[1]);
    assert.equal(prompts[0].includes('reviewer-b'), false);
    assert.match(prompts[0], /只能引用/);
    const cross = buildCrossReviewPrompt('add subtraction', packet, dual.first, dual.second);
    assertUtf8Prompt(cross);
    assert.match(cross, /cross|交叉复核|第一位/);
    const crossResult = await runCrossReview(async () => ({ text: JSON.stringify({ status: 'COMPLETED', missedByFirst: [], falseApprove: [], falseReject: [], evidenceErrors: [], conflicts: [], notes: [] }) }), { requirement: 'add subtraction', packet, context, suggestions }, dual);
    assert.equal(crossResult.status, 'COMPLETED');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L4 records timeout and independent disagreement without overwriting either review', async () => {
  const { root, packet, context, suggestions } = setup();
  const pass = makeReport(packet, suggestions);
  const fail = makeReport(packet, suggestions, [{ item: 'partial_update', status: 'FAIL' }]);
  try {
    const dual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(pass) }),
      async () => ({ text: JSON.stringify(fail) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.ok(dual.conflicts.some((conflict) => conflict.item === 'partial_update'));
    assert.equal(dual.first.report?.checks.find((check) => check.item === 'partial_update')?.status, 'PASS');
    assert.equal(dual.second.report?.checks.find((check) => check.item === 'partial_update')?.status, 'FAIL');
    const timeout = await runDualIndependentReviews(
      async () => ({ text: '', timedOut: true }),
      async () => ({ text: JSON.stringify(pass) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(timeout.first.status, 'TIMEOUT');
    assert.equal(timeout.second.status, 'COMPLETED');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L5 PASS requires two complete evidence-valid reviews, clean cross review and passing tests', async () => {
  const { root, packet, context, suggestions } = setup();
  try {
    const pass = makeReport(packet, suggestions);
    const dual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(pass) }),
      async () => ({ text: JSON.stringify(pass) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    const result = evaluateProgrammaticGate({ packet, context, dual, crossReview: passCross(), testExitCode: 0 });
    assert.equal(result.decision, 'PASS', JSON.stringify(result.reasons));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L5 blocks a real Node command that exits zero without registering tests', async () => {
  const { root, packet, context, suggestions } = setup(true);
  try {
    assert.equal(packet.testExitCode, 0);
    const approved = makeReport(packet, suggestions);
    const dual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(approved) }),
      async () => ({ text: JSON.stringify(approved) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    const outcome = evaluateProgrammaticGate({ packet, context, dual, crossReview: passCross(), testExitCode: 0 });
    assert.equal(outcome.decision, 'BLOCKED');
    assert.match(outcome.reasons.join(' '), /没有注册用例|0 项测试/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L5 BLOCKED for missing evidence, timeout, unknown, conflicts, false approve and stale HEAD', async () => {
  const { root, packet, context, suggestions } = setup();
  try {
    const pass = makeReport(packet, suggestions);
    const unknown = makeReport(packet, suggestions, [{ item: 'boundary_conditions', status: 'UNKNOWN' }]);
    const fail = makeReport(packet, suggestions, [{ item: 'partial_update', status: 'FAIL' }]);
    const dual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(pass) }),
      async () => ({ text: JSON.stringify(unknown) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(evaluateProgrammaticGate({ packet, context, dual, crossReview: passCross(), testExitCode: 0 }).decision, 'BLOCKED');

    const conflictDual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(pass) }),
      async () => ({ text: JSON.stringify(fail) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(evaluateProgrammaticGate({ packet, context, dual: conflictDual, crossReview: passCross(), testExitCode: 0 }).decision, 'BLOCKED');

    const passDual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(pass) }),
      async () => ({ text: JSON.stringify(pass) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(evaluateProgrammaticGate({ packet, context, dual: passDual, crossReview: failCross(), testExitCode: 0 }).decision, 'BLOCKED');
    assert.equal(evaluateProgrammaticGate({ packet, context, dual: passDual, crossReview: passCross(), testExitCode: null }).decision, 'BLOCKED');

    const timeoutDual = await runDualIndependentReviews(
      async () => ({ text: '', timedOut: true }),
      async () => ({ text: JSON.stringify(pass) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(evaluateProgrammaticGate({ packet, context, dual: timeoutDual, crossReview: passCross(), testExitCode: 0 }).decision, 'BLOCKED');

    const forged = makeReport(packet, suggestions);
    forged.checks[0].evidenceIds = ['ev_forged'];
    const forgedDual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(forged) }),
      async () => ({ text: JSON.stringify(pass) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(evaluateProgrammaticGate({ packet, context, dual: forgedDual, crossReview: passCross(), testExitCode: 0 }).decision, 'BLOCKED');

    const staleContext = { ...context, gitHead: 'stale' };
    assert.equal(evaluateProgrammaticGate({ packet, context: staleContext, dual: passDual, crossReview: passCross(), testExitCode: 0 }).decision, 'BLOCKED');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('evidence manifest binds collector, task, HEAD, evidence hashes and hash chain', () => {
  const { root, packet } = setup();
  try {
    const key = 'local-manifest-key-32-bytes-long';
    const first = attachEvidenceManifest(packet, key);
    assert.equal(verifyEvidenceManifest(packet, key).valid, true);
    assert.equal(verifyEvidenceManifest(packet, 'wrong-key-32-bytes-long!!').valid, false);
    const tampered = JSON.parse(JSON.stringify(packet));
    tampered.testOutput += 'tampered';
    assert.equal(verifyEvidenceManifest(tampered, key).valid, false);
    const secondPacket = JSON.parse(JSON.stringify(packet));
    const second = attachEvidenceManifest(secondPacket, key, first.manifestHash);
    assert.equal(verifyEvidenceManifest(secondPacket, key, first).valid, true);
    assert.equal(second.previousManifestHash, first.manifestHash);
    const secondNoPrevious = createEvidenceManifest(secondPacket, key);
    assert.equal(verifyEvidenceManifest({ ...secondPacket, manifest: secondNoPrevious.manifest, manifestSignature: secondNoPrevious.signature }, key, first).valid, false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('test evidence separates executed, passed, coverage and planted-defect detection', () => {
  const { root, packet } = setup();
  try {
    const ordinary = assessTestEvidence(packet);
    assert.equal(ordinary.executed, true);
    assert.equal(ordinary.passed, true);
    assert.equal(ordinary.coversChangedFiles, true);
    assert.equal(ordinary.canDetectPlantedDefect, 'UNKNOWN');
    const probed = assessTestEvidence(packet, { executed: true, exitCode: 1, output: 'expected failure' });
    assert.equal(probed.canDetectPlantedDefect, 'PASS');
    assert.equal(assessTestEvidence(packet, { executed: true, exitCode: null, output: 'interrupted' })
      .canDetectPlantedDefect, 'UNKNOWN');
    const empty = JSON.parse(JSON.stringify(packet));
    const output = empty.evidence.find((item: any) => item.kind === 'test_output');
    output.content = 'TAP version 13\n# tests 0\n# pass 0\n# fail 0\n# skipped 0\n# todo 0\n';
    empty.testOutput = output.content;
    assert.equal(assessTestEvidence(empty).passed, false);
    assert.match(assessTestEvidence(empty).details.join(' '), /0 项测试/);
    const failing = JSON.parse(JSON.stringify(packet));
    failing.testExitCode = 1;
    assert.equal(assessTestEvidence(failing).passed, false);
    const missingOutput = JSON.parse(JSON.stringify(packet));
    missingOutput.evidence = missingOutput.evidence.filter((record: any) => record.kind !== 'test_output');
    assert.equal(assessTestEvidence(missingOutput).executed, false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L4 performs one bounded format repair without adding Evidence IDs', async () => {
  const { root, packet, context, suggestions } = setup();
  try {
    const valid = makeReport(packet, suggestions);
    const invalid: any = JSON.parse(JSON.stringify(valid));
    invalid.checks[0].evidenceIds = invalid.checks[0].evidenceIds.join(', ');
    let calls = 0;
    const repaired = await runDualIndependentReviews(
      async () => { calls += 1; return { text: calls === 1 ? JSON.stringify(invalid) : JSON.stringify(valid) }; },
      async () => ({ text: JSON.stringify(valid) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(calls, 2);
    assert.equal(repaired.first.status, 'COMPLETED');
    assert.equal(repaired.first.repaired, true);
    assert.ok(repaired.first.originalRaw?.includes(invalid.checks[0].evidenceIds));

    const introduced: any = JSON.parse(JSON.stringify(valid));
    introduced.checks[0].evidenceIds = ['ev_00000000000000000000000000000000'];
    let calls2 = 0;
    const bad = await runDualIndependentReviews(
      async () => { calls2 += 1; return { text: calls2 === 1 ? JSON.stringify({ ...invalid, checks: invalid.checks.map((c: any) => c.item === 'requirements_complete' ? { ...c, evidenceIds: 'ev_79f8a07ad195f88973d7001e43a16ce7' } : c) }) : JSON.stringify(introduced) }; },
      async () => ({ text: JSON.stringify(valid) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(bad.first.status, 'FORMAT_ERROR');
    assert.match(String(bad.first.error), /introduced|repair/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L5 BLOCKED for empty/format-error reports and runs both reviewers concurrently', async () => {
  const { root, packet, context, suggestions } = setup();
  try {
    let active = 0;
    let maxActive = 0;
    const emptyDual = await runDualIndependentReviews(
      async () => { active += 1; maxActive = Math.max(maxActive, active); await new Promise((resolve) => setTimeout(resolve, 10)); active -= 1; return { text: '' }; },
      async () => { active += 1; maxActive = Math.max(maxActive, active); await new Promise((resolve) => setTimeout(resolve, 10)); active -= 1; return { text: '{}' }; },
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(maxActive, 2);
    const result = evaluateProgrammaticGate({ packet, context, dual: emptyDual, crossReview: passCross(), testExitCode: 0 });
    assert.equal(result.decision, 'BLOCKED');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L3 forged evidence and L5 AI approved=true cannot produce PASS', async () => {
  const { root, packet, context, suggestions } = setup();
  try {
    const approved = makeReport(packet, suggestions, [{ item: 'partial_update', status: 'FAIL' }]);
    approved.approved = true;
    const dual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(approved) }),
      async () => ({ text: JSON.stringify(approved) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    const result = evaluateProgrammaticGate({ packet, context, dual, crossReview: passCross(), testExitCode: 0 });
    assert.notEqual(result.decision, 'PASS');
    assert.equal(result.decision, 'BLOCKED');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('L5 REJECTED for evidence-valid FAIL or failing test, never trusts AI approved', async () => {
  const { root, packet, context, suggestions } = setup();
  try {
    const fail = makeReport(packet, suggestions, [{ item: 'partial_update', status: 'FAIL' }]);
    const dual = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(fail) }),
      async () => ({ text: JSON.stringify(fail) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    const rejected = evaluateProgrammaticGate({ packet, context, dual, crossReview: passCross(), testExitCode: 0 });
    assert.equal(rejected.decision, 'REJECTED');
    assert.ok(rejected.failedChecks.includes('partial_update'));
    const testFailure = await runDualIndependentReviews(
      async () => ({ text: JSON.stringify(makeReport(packet, suggestions)) }),
      async () => ({ text: JSON.stringify(makeReport(packet, suggestions)) }),
      { requirement: 'add subtraction', packet, context, suggestions },
    );
    assert.equal(evaluateProgrammaticGate({ packet, context, dual: testFailure, crossReview: passCross(), testExitCode: 1 }).decision, 'REJECTED');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
