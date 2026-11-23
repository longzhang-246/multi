import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSecurityRules } from '../src/core/security-rules';
import { toReviewFindings } from '../src/core/review';

test('安全规则：动态 eval 为 Critical，固定字面量 eval 为 Medium', () => {
  const dynamic = evaluateSecurityRules('src/a.js', 'function f(a,b){ return eval(`${a} * ${b}`); }');
  assert.equal(dynamic.find((finding) => finding.ruleId === 'SEC-EVAL-DYNAMIC')?.severity, 'Critical');
  assert.equal(dynamic.find((finding) => finding.ruleId === 'SEC-EVAL-DYNAMIC')?.line, 1);
  const literal = evaluateSecurityRules('src/a.js', "const x = eval('1 + 2');");
  assert.equal(literal.find((finding) => finding.ruleId === 'SEC-EVAL-LITERAL')?.severity, 'Medium');
  assert.equal(literal.some((finding) => finding.ruleId === 'SEC-EVAL-DYNAMIC'), false);
});

test('安全规则：每条命中都保留 ruleId、名称、证据位置和确定性来源', () => {
  const findings = evaluateSecurityRules('src/secret.js', "const password = 'x';\nconst secret = 'y';");
  assert.deepEqual(findings.map((finding) => finding.ruleId), ['SEC-HARDCODED-PASSWORD', 'SEC-HARDCODED-SECRET']);
  assert.ok(findings.every((finding) => finding.source === 'rule' && finding.evidence?.includes(finding.ruleId as string)));
});

test('Reviewer 原始判断保留，通用文本中的 eval 不会被伪装成系统 Critical', () => {
  const findings = toReviewFindings(['src/a.js:2: 使用 eval']);
  assert.equal(findings[0].severity, 'Medium');
  assert.equal(findings[0].source, undefined);
});
