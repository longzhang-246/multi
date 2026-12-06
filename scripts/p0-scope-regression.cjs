'use strict';
const assert = require('node:assert/strict');
const {
  sanitizeRuleContext,
  createRequirementFingerprint,
  validateFingerprint,
  scopeViolations,
  planScopeIssues,
} = require('../dist/src/core/requirement-scope.js');

const clockGoal = '做一个孙悟空样式的时钟';
const core = ['显示设备本地时间', '孙悟空主题'];

// 1. 时钟任务注入温度测试经验：只保留通用工程经验，不注入温度业务。
const contaminated = [
  '[rule_1] 经验：自动验证网页功能: 验收用例 1｜输入32摄氏度并选择转换为华氏度 → 显示89.6；解决：先读取失败日志和检查点，缩小改动范围，补充测试后重试。',
  '[rule_2] 验收必须验证真实核心功能: 必须实际执行核心功能。',
].join('\n');
const cleaned = sanitizeRuleContext(contaminated);
assert.match(cleaned, /通用工程经验/);
assert.match(cleaned, /先读取失败日志/);
assert.doesNotMatch(cleaned, /摄氏度|华氏度|温度/);
assert.match(cleaned, /真实核心功能/);

// 2. 温度转换器任务本身必须正常执行，不能被时钟规则误伤。
assert.deepEqual(planScopeIssues('做一个温度转换器', '验收：输入32摄氏度转换为华氏度'), []);
assert.deepEqual(
  scopeViolations({
    goal: '做一个温度转换器',
    coreFunctions: ['摄氏度/华氏度转换'],
    changedFiles: ['index.html'],
    allowedFiles: ['index.html'],
    diffText: '<title>温度转换器</title><input id="temperature">',
  }),
  [],
);
assert.deepEqual(planScopeIssues(clockGoal, '页面采用猪八戒主题作为设计元素'), [], '设计要求可以保留，不应按关键词误删');

// 3. 两个项目同时运行：需求 ID/指纹必须不同，彼此上下文不共享。
const clockFp = createRequirementFingerprint({ goal: clockGoal, projectId: 'prj_clock', coreFunctions: core, allowedFiles: ['index.html'] });
const tempFp = createRequirementFingerprint({ goal: '做一个温度转换器', projectId: 'prj_temp', coreFunctions: ['温度转换'], allowedFiles: ['index.html'] });
assert.notEqual(clockFp.requirementId, tempFp.requirementId);
assert.notEqual(clockFp.hash, tempFp.hash);
assert.equal(clockFp.projectId, 'prj_clock');
assert.equal(tempFp.projectId, 'prj_temp');

// 4. 成员引用旧项目内容：不能覆盖当前冻结需求。
const oldContentIssues = scopeViolations({
  goal: clockGoal,
  coreFunctions: core,
  changedFiles: ['index.html'],
  allowedFiles: ['index.html'],
  diffText: '<title>孙悟空温度转换器</title><input id="temperature">',
});
assert.ok(oldContentIssues.some((issue) => /业务模块|时钟/.test(issue)), 'old temperature content must be blocked');
const validClockIssues = scopeViolations({
  goal: clockGoal,
  coreFunctions: core,
  changedFiles: ['index.html'],
  allowedFiles: ['index.html'],
  diffText: '<title>花果山时钟</title><script>setInterval(() => new Date(), 1000)</script>',
});
assert.deepEqual(validClockIssues, []);
assert.equal(validateFingerprint({ projectId: 'prj_clock', requirementFingerprint: clockFp }).length, 0);

// 5. 大脑重新分配任务：需求 ID 稳定，任务文件范围变化不能改写冻结需求。
const reassigned = createRequirementFingerprint({ goal: clockGoal, projectId: 'prj_clock', coreFunctions: core, allowedFiles: ['index.html', 'styles.css'] });
assert.equal(reassigned.requirementId, clockFp.requirementId);
assert.equal(reassigned.version, clockFp.version);
assert.equal(reassigned.hash, clockFp.hash);

// 6. 暂停后恢复：同一任务指纹仍能通过校验，任务上下文不被重置。
const pausedTask = { projectId: 'prj_clock', requirementFingerprint: clockFp };
assert.deepEqual(validateFingerprint(pausedTask), []);
const tampered = { ...clockFp, coreFunctions: ['显示设备本地时间'] };
assert.ok(validateFingerprint({ projectId: 'prj_clock', requirementFingerprint: tampered }).length > 0, 'tampered fingerprint must be rejected');

console.log('P0 scope regression: 6/6 PASS');
