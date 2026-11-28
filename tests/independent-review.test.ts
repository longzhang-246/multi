import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REVIEW_CHECKLIST,
  StructuredReview,
  buildFormatRepairPrompt,
  buildReviewPrompt,
  evidenceCompleteness,
  parseStructuredReview,
  reviewGate,
} from '../src/core/independent-review';

const HEAD = 'abc123';

function check(item: string, overrides: Record<string, unknown> = {}) {
  return {
    item,
    applicable: true,
    applicabilityReason: '',
    status: 'PASS',
    codeEvidence: [{ path: 'src/task-log.js', location: 'L10' }],
    diffEvidence: [{ path: 'diff', location: 'L10' }],
    testEvidence: [{ path: 'tests/task-log.test.js', location: 'deep isolation' }],
    testResult: 'node --test: 11/11 pass',
    issues: [],
    unresolved: [],
    ...overrides,
  };
}

function validReview(overrides: Partial<StructuredReview> = {}): StructuredReview {
  return {
    schemaVersion: 2,
    gitHead: HEAD,
    approved: true,
    reviewState: 'APPROVED',
    issues: [],
    requirements_covered: ['requirement'],
    tests_valid: true,
    evidence: ['src/task-log.js', 'tests/task-log.test.js'],
    unknowns: [],
    confidence: 'high',
    checks: REVIEW_CHECKLIST.map((item) => check(item)),
    ...overrides,
  } as StructuredReview;
}

test('complete PASS review with HEAD and evidence is accepted', () => {
  assert.equal(reviewGate(validReview(), HEAD).accepted, true);
  assert.equal(evidenceCompleteness(validReview(), HEAD), 1);
});

test('UNKNOWN is never accepted', () => {
  const review = validReview({ checks: REVIEW_CHECKLIST.map((item) => item === 'shallow_copy' ? check(item, { status: 'UNKNOWN', codeEvidence: [], diffEvidence: [], testEvidence: [], testResult: '' }) : check(item)) } as any);
  assert.equal(reviewGate(review, HEAD).accepted, false);
});

test('N/A is allowed only for async_concurrency with reason', () => {
  const allowed = validReview({ checks: REVIEW_CHECKLIST.map((item) => item === 'async_concurrency' ? check(item, { status: 'N/A', applicable: false, applicabilityReason: 'module is synchronous and requirement does not specify concurrency', codeEvidence: [], diffEvidence: [], testEvidence: [], testResult: '' }) : check(item)) } as any);
  assert.equal(reviewGate(allowed, HEAD).accepted, true);
  const disallowed = validReview({ checks: REVIEW_CHECKLIST.map((item) => item === 'security' ? check(item, { status: 'N/A', applicable: false, applicabilityReason: 'not applicable', codeEvidence: [], diffEvidence: [], testEvidence: [], testResult: '' }) : check(item)) } as any);
  assert.equal(reviewGate(disallowed, HEAD).accepted, false);
});

test('HEAD mismatch invalidates a previously valid review', () => {
  assert.equal(reviewGate(validReview(), 'different').accepted, false);
  assert.equal(evidenceCompleteness(validReview(), 'different'), 0);
});

test('PASS without code/diff/test evidence is rejected', () => {
  const review = validReview({ checks: REVIEW_CHECKLIST.map((item) => item === 'tests_sufficient' ? check(item, { testEvidence: [] }) : check(item)) } as any);
  const gate = reviewGate(review, HEAD);
  assert.equal(gate.accepted, false);
  assert.ok(gate.reasons.some((reason) => reason.includes('no-test-evidence')));
});

test('schema parser rejects missing schema version, invalid status and incomplete checklist', () => {
  const missingSchema = validReview();
  delete (missingSchema as any).schemaVersion;
  assert.throws(() => parseStructuredReview(JSON.stringify(missingSchema)), /schemaVersion/);
  const badStatus = validReview({ checks: [{ ...check('requirements_complete'), status: 'MAYBE' }, ...REVIEW_CHECKLIST.slice(1).map((item) => check(item))] } as any);
  assert.throws(() => parseStructuredReview(JSON.stringify(badStatus)), /invalid status/);
  const incomplete = validReview({ checks: [check('requirements_complete')] } as any);
  assert.throws(() => parseStructuredReview(JSON.stringify(incomplete)), /incomplete/);
});

test('prompt contains fixed schema, HEAD and N/A rules; repair prompt preserves conclusion', () => {
  const prompt = buildReviewPrompt({
    requirement: 'implement task log', requirementBaseline: 'must not change', plan: { tasks: 1 },
    diff: 'diff --git', beforeCode: 'old', afterCode: 'new', testFile: 'test code', testOutput: 'pass',
    repositoryPath: 'E:/tmp/repo', gitHead: HEAD,
  });
  assert.match(prompt, /schemaVersion/);
  assert.match(prompt, /N\/A/);
  assert.match(prompt, /abc123/);
  const repair = buildFormatRepairPrompt('{"approved":true}');
  assert.match(repair, /不得改变原始审查结论/);
  assert.match(repair, /不得新增或补造证据/);
});
