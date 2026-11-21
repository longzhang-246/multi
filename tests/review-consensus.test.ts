import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveReviewerConsensus } from '../src/core/review-consensus';
import { ReviewFinding } from '../src/core/types';

function finding(severity: ReviewFinding['severity'], explanation: string): ReviewFinding {
  return { severity, file: 'src/a.js', line: 1, issueType: 'security', explanation, suggestedFix: 'remove' };
}

test('冲突 A：GPT Critical + DeepSeek Low + Qwen High -> 阻止', () => {
  const result = resolveReviewerConsensus([
    { provider: 'openai', approved: false, findings: [finding('Critical', 'hardcoded password')] },
    { provider: 'deepseek', approved: true, findings: [finding('Low', 'unused constant')] },
    { provider: 'qwen', approved: false, findings: [finding('High', 'credential leak')] },
  ]);
  assert.equal(result.approved, false);
  assert.equal(result.blocked, true);
  assert.match(result.reason, /Critical\/High/);
});

test('冲突 B：GPT/Qwen 通过 + DeepSeek 拒绝 -> 不做多数投票', () => {
  const result = resolveReviewerConsensus([
    { provider: 'openai', approved: true, findings: [] },
    { provider: 'deepseek', approved: false, findings: [finding('Medium', 'logic issue')] },
    { provider: 'qwen', approved: true, findings: [] },
  ]);
  assert.equal(result.approved, false);
  assert.equal(result.blocked, true);
  assert.match(result.reason, /未批准/);
});

test('冲突 C：三种不同严重性 -> 阻止', () => {
  const result = resolveReviewerConsensus([
    { provider: 'openai', approved: true, findings: [finding('Low', 'style')] },
    { provider: 'deepseek', approved: false, findings: [finding('Critical', 'secret')] },
    { provider: 'qwen', approved: false, findings: [finding('Medium', 'logic')] },
  ]);
  assert.equal(result.approved, false);
  assert.equal(result.blocked, true);
});

test('Reviewer 故障不能被其他 Reviewer 的批准覆盖', () => {
  const result = resolveReviewerConsensus([
    { provider: 'openai', approved: true, findings: [] },
    { provider: 'deepseek', approved: true, findings: [], error: 'timeout' },
    { provider: 'qwen', approved: true, findings: [] },
  ]);
  assert.equal(result.approved, false);
  assert.equal(result.blocked, true);
});

test('全部批准且无 High/Critical 才批准', () => {
  const result = resolveReviewerConsensus([
    { provider: 'openai', approved: true, findings: [finding('Low', 'style')] },
    { provider: 'deepseek', approved: true, findings: [] },
    { provider: 'qwen', approved: true, findings: [] },
  ]);
  assert.equal(result.approved, true);
  assert.equal(result.blocked, false);
});
