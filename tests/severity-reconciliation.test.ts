import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileSeverity } from '../src/core/orchestrator';
import { ReviewFinding } from '../src/core/types';

function finding(severity: ReviewFinding['severity'], explanation: string, ruleId?: string): ReviewFinding {
  return { severity, file: 'src/a.js', line: 2, issueType: 'security', explanation, ruleId };
}

test('severity conflict: Reviewer Medium/Low vs rule Critical is recorded', () => {
  for (const severity of ['Medium', 'Low'] as const) {
    const conflicts = reconcileSeverity([finding(severity, 'eval risk')], [finding('Critical', 'dynamic execution', 'SEC-EVAL-DYNAMIC')]);
    assert.equal(conflicts.length, 1);
    assert.equal(conflicts[0].type, 'severity_conflict');
    assert.equal(conflicts[0].ruleSeverity, 'Critical');
    assert.equal(conflicts[0].reviewerSeverity, severity);
  }
});

test('severity conflict: Reviewer Critical vs rule Medium is retained for audit', () => {
  const conflicts = reconcileSeverity([finding('Critical', 'eval risk')], [finding('Medium', 'literal eval', 'SEC-EVAL-LITERAL')]);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].ruleId, 'SEC-EVAL-LITERAL');
});

test('severity reconciliation: matching judgments produce no conflict', () => {
  assert.deepEqual(reconcileSeverity([finding('Critical', 'dynamic eval')], [finding('Critical', 'dynamic execution', 'SEC-EVAL-DYNAMIC')]), []);
});
