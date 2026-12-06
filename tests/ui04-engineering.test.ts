import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EngineeringRuleCenter } from '../src/core/engineering-rules';

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui04-'));
  const file = path.join(dir, 'engineering-rules.json');
  return { file, rules: new EngineeringRuleCenter(file) };
}

test('UI-04 规则可以提交审核、批准、拒绝，并持久化', () => {
  const { file, rules } = fixture();
  const created = rules.addRule({ name: 'UI04 规则', content: '必须记录解决方案', source: 'deepseek' }, 'deepseek').rule;
  assert.equal(created.state, 'DRAFT');
  assert.equal(rules.submitRuleReview(created.ruleId)?.state, 'PENDING_REVIEW');
  assert.equal(rules.approveRule(created.ruleId, 'user')?.state, 'ACTIVE');
  const another = rules.addRule({ name: 'UI04 拒绝', content: '重复规则', source: 'deepseek' }, 'deepseek').rule;
  assert.equal(rules.rejectRule(another.ruleId, 'user')?.state, 'DEPRECATED');
  const reopened = new EngineeringRuleCenter(file);
  assert.equal(reopened.listRules().find((rule) => rule.ruleId === created.ruleId)?.state, 'ACTIVE');
  assert.equal(reopened.listRules().find((rule) => rule.ruleId === another.ruleId)?.state, 'DEPRECATED');
});

test('UI-04 P0/P1 缺陷未提供修复方案时不得直接 verified', () => {
  const { rules } = fixture();
  const p0 = rules.addDefect({ title: 'P0 门禁', description: '阻断', severity: 'P0' });
  assert.throws(() => rules.updateDefect(p0.defectId, { status: 'verified' }), /P0\/P1/);
  const verified = rules.updateDefect(p0.defectId, { status: 'verified', resolution: '已修复并验证' });
  assert.equal(verified?.status, 'verified');
  assert.equal(rules.defectGate().blocked, false);
});
