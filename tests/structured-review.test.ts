import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toReviewFindings } from '../src/core/review';

test('Review issues 规范化为结构化 findings：Critical/High 不得静默合并', () => {
  const findings = toReviewFindings([
    'src/slug.js:11: 硬编码密码 admin123',
    'src/slug.js:12: 使用 eval 代码注入',
    'src/slug.js:20: 测试失败: node --test',
    'src/math.js:3: TODO 命名',
  ]);
  assert.equal(findings.length, 4);
  assert.equal(findings[0].severity, 'Critical');
  assert.equal(findings[0].file, 'src/slug.js');
  assert.equal(findings[0].line, 11);
  assert.equal(findings[0].issueType, 'security');
  assert.ok(findings[0].suggestedFix);
  assert.equal(findings[2].severity, 'High');
  assert.equal(findings[2].issueType, 'test');
  assert.equal(findings[3].severity, 'Low');
});
