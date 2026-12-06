import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  approvalFromFindings,
  calibrateFinding,
  parseReviewerResponse,
} from '../src/core/review-schema';

test('Reviewer Schema：合法 findings/severity 解析，非法结构拒绝', () => {
  const parsed = parseReviewerResponse(JSON.stringify({
    approved: false,
    findings: [
      { severity: 'Medium', file: 'src/a.js', line: 1, issueType: 'quality', explanation: 'style' },
      { severity: 'Low', issueType: 'quality', explanation: 'format' },
    ],
  }));
  assert.equal(parsed.approved, false);
  assert.equal(parsed.findings.length, 2);
  assert.equal(approvalFromFindings(parsed.approved, parsed.findings), true);

  assert.throws(() => parseReviewerResponse('not json'), /Unexpected|JSON|token|position/i);
  assert.throws(() => parseReviewerResponse('{"issues":[]}'), /approved/);
  assert.throws(() => parseReviewerResponse('{"approved":true,"findings":[{"severity":"Urgent","explanation":"x"}]}'), /severity/);
});

test('Reviewer Schema：Critical/High 阻止，Medium/Low 不阻止；风格 High 降为 Low', () => {
  const high = parseReviewerResponse('{"approved":true,"findings":[{"severity":"High","explanation":"功能错误"}]}');
  assert.equal(approvalFromFindings(high.approved, high.findings), false);
  const critical = parseReviewerResponse('{"approved":true,"findings":[{"severity":"Critical","explanation":"eval injection"}]}');
  assert.equal(approvalFromFindings(critical.approved, critical.findings), false);
  const low = parseReviewerResponse('{"approved":false,"findings":[{"severity":"High","explanation":"文件末尾缺少换行符（格式问题）"}]}');
  assert.equal(low.findings[0].severity, 'Low');
  assert.equal(approvalFromFindings(low.approved, low.findings), true);
  assert.equal(calibrateFinding({ severity: 'High', issueType: 'quality', explanation: 'TODO' }).severity, 'Low');
});

test('Reviewer Schema：支持代码围栏与字符串内控制字符', () => {
  const parsed = parseReviewerResponse('```json\n{"approved":true,"findings":[{"severity":"Low","explanation":"line1\nline2"}]}\n```');
  assert.equal(parsed.findings[0].severity, 'Low');
  assert.match(parsed.findings[0].explanation, /line1/);
});
