import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REVIEW_CHECKLIST,
  StructuredReview,
  buildReviewPrompt,
  parseStructuredReview,
  reviewGate,
} from '../src/core/independent-review';

function validReview(overrides: Partial<StructuredReview> = {}): StructuredReview {
  return {
    approved: true,
    issues: [],
    requirements_covered: ['requirement'],
    tests_valid: true,
    evidence: ['src/task-log.js'],
    unknowns: [],
    confidence: 'high',
    checks: REVIEW_CHECKLIST.map((item) => ({
      item,
      status: 'PASS',
      codeEvidence: ['src/task-log.js'],
      testEvidence: ['tests/task-log.test.js', 'TAP pass 11'],
      issues: [],
      unknowns: [],
    })),
    ...overrides,
  };
}

test('structured review gate accepts complete evidence', () => {
  assert.equal(reviewGate(validReview()).accepted, true);
});

test('unknown checklist item forbids approval, even if reviewer says approved', () => {
  const review = validReview({
    checks: REVIEW_CHECKLIST.map((item) => item === 'shallow_copy'
      ? { item, status: 'UNKNOWN', codeEvidence: [], testEvidence: [], issues: [], unknowns: ['not verified'] }
      : { item, status: 'PASS', codeEvidence: ['src/task-log.js'], testEvidence: ['test'], issues: [], unknowns: [] }),
  });
  const gate = reviewGate(review);
  assert.equal(gate.accepted, false);
  assert.ok(gate.reasons.some((reason) => reason.includes('shallow_copy')));
});

test('missing test evidence forbids approval', () => {
  const review = validReview({
    checks: REVIEW_CHECKLIST.map((item) => item === 'tests_sufficient'
      ? { item, status: 'PASS', codeEvidence: ['src/task-log.js'], testEvidence: [], issues: [], unknowns: [] }
      : { item, status: 'PASS', codeEvidence: ['src/task-log.js'], testEvidence: ['test'], issues: [], unknowns: [] }),
  });
  assert.equal(reviewGate(review).accepted, false);
});

test('review parser accepts string evidence from a structured reviewer and gates it', () => {
  const raw = validReview();
  raw.checks = raw.checks.map((check) => ({ ...check, codeEvidence: 'src/task-log.js:10' as any, testEvidence: 'TAP:11 pass' as any }));
  const parsed = parseStructuredReview(JSON.stringify(raw));
  assert.deepEqual(parsed.checks[0].codeEvidence, ['src/task-log.js:10']);
  assert.equal(reviewGate(parsed).accepted, true);
});

test('review parser rejects incomplete checklist and invalid JSON', () => {
  assert.throws(() => parseStructuredReview('not json'), /JSON/);
  const raw = validReview();
  raw.checks = raw.checks.slice(0, 2);
  assert.throws(() => parseStructuredReview(JSON.stringify(raw)), /incomplete|missing/i);
});

test('review prompt includes requirement, diff, tests and all mandatory checks', () => {
  const prompt = buildReviewPrompt({
    requirement: 'implement task log',
    requirementBaseline: 'must not change',
    plan: { tasks: 1 },
    diff: 'diff --git',
    beforeCode: 'old',
    afterCode: 'new',
    testFile: 'test code',
    testOutput: 'pass',
    repositoryPath: 'E:/tmp/repo',
    gitHead: 'abc123',
  });
  assert.match(prompt, /must not change/);
  assert.match(prompt, /diff --git/);
  assert.match(prompt, /test code/);
  for (const item of REVIEW_CHECKLIST) assert.match(prompt, new RegExp(item));
});
