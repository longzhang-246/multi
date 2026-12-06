import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EngineeringRuleCenter } from '../src/core/engineering-rules';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { tempDir } from './helpers';

function center() {
  const dir = tempDir();
  return { dir, file: path.join(dir, 'engineering-rules.json'), rules: new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json')) };
}

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

test('规则中心：22 条初始规则持久化、重启恢复、状态与版本', () => {
  const c = center();
  assert.equal(c.rules.listRules().length, 22);
  assert.equal(c.rules.listRules('ACTIVE').length, 22);
  const reopened = new EngineeringRuleCenter(c.file);
  assert.equal(reopened.listRules().length, 22);
  const rule = reopened.listRules()[0];
  const version = rule.version;
  const approved = reopened.approveRule(rule.ruleId, 'user');
  assert.equal(approved?.state, 'ACTIVE');
  assert.equal(approved!.version, version + 1);
});

test('错误记录：新增、持久化、重启恢复、去重、多来源', () => {
  const c = center();
  const first = c.rules.addError({ title: '硬编码密钥', description: 'src/a.js 包含 key', rootCause: '未使用 env', source: 'deepseek', severity: 'High', evidence: [{ path: 'src/a.js' }] }, 'deepseek');
  assert.equal(first.occurrences, 1);
  const same = c.rules.addError({ title: '硬编码密钥', description: '再次发生', rootCause: '未使用 env', source: 'openai' }, 'openai');
  assert.equal(same.errorId, first.errorId);
  assert.equal(same.occurrences, 2);
  const other = c.rules.addError({ title: '来源未知', description: '外部导入', source: 'unknown' }, 'unknown');
  assert.equal(other.source, 'unknown');
  const reopened = new EngineeringRuleCenter(c.file);
  assert.equal(reopened.listErrors().length, 2);
  assert.equal(reopened.listErrors().find((e) => e.errorId === first.errorId)?.occurrences, 2);
});

test('规则状态：AI 提案只能 DRAFT，用户批准才 ACTIVE，未批准不进入执行上下文', () => {
  const c = center();
  const result = c.rules.addRule({ name: 'AI 新规则', content: 'AI must never do X', source: 'deepseek', level: 'high' }, 'deepseek');
  assert.equal(result.rule.state, 'DRAFT');
  assert.equal(c.rules.selectRules({ text: 'AI must never do X', role: 'worker' }).some((r) => r.ruleId === result.rule.ruleId), false);
  const approved = c.rules.approveRule(result.rule.ruleId, 'user');
  assert.equal(approved?.state, 'ACTIVE');
  assert.equal(c.rules.selectRules({ text: 'AI must never do X', role: 'worker' }).some((r) => r.ruleId === result.rule.ruleId), true);
});

test('规则冲突：AI 不得静默覆盖 ACTIVE 规则，必须挂起', () => {
  const c = center();
  const existing = c.rules.listRules('ACTIVE').find((rule) => rule.level === 'critical' || rule.level === 'high');
  assert.ok(existing);
  const result = c.rules.addRule({ key: existing.key, name: existing.name, content: 'AI 试图覆盖', source: 'qwen' }, 'qwen');
  assert.ok(result.conflict);
  assert.equal(result.rule.state, 'PENDING_REVIEW');
  assert.equal(c.rules.listConflicts().filter((x) => x.status === 'pending').length, 1);
  assert.equal(c.rules.listRules('ACTIVE').find((r) => r.ruleId === existing.ruleId)?.content, existing.content);
  assert.equal(c.rules.deprecateRule(existing.ruleId, 'qwen'), undefined);
});

test('规则读取与命中统计：Planner/Worker/Reviewer/Fixer/Integrator 可读取，违规统计阻止次数', () => {
  const c = center();
  for (const stage of ['planner', 'worker', 'reviewer', 'fixer', 'integrator']) {
    c.rules.selectRules({ text: 'Provider 路由安全', role: 'worker', stage, taskId: `task-${stage}`, provider: 'scripted' });
  }
  assert.ok(c.rules.listReads(100).some((r) => r.stage === 'planner'));
  assert.ok(c.rules.listReads(100).some((r) => r.stage === 'integrator'));
  c.rules.addRule({ name: '禁止 test 文件', content: '禁止路径 src/violation.js', appliesTo: ['worker'], level: 'critical', enforced: true, action: 'block', check: { type: 'forbidden_path', pattern: 'src/violation\\.js' } }, 'user');
  const task = { id: 't1', projectId: 'p1', taskKey: 'k', inputHash: 'h', title: 'x', description: 'x', role: 'worker', status: 'Running', priority: 1, dependsOn: [], fileClaims: ['src/violation.js'], acceptance: { file: 'node', args: [], display: 'x' }, provider: 'scripted', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 0, timeoutMs: 1, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as any;
  const result = c.rules.check({ task, stage: 'worker', changedFiles: ['src/violation.js'] });
  assert.equal(result.blocked, true);
  assert.equal(c.rules.stats().blocked, 1);
  assert.equal(c.rules.listErrors().length, 1);
  assert.ok(c.rules.listErrors()[0].evidence.length > 0);
});

test('规则中心 API 数据可序列化为 UI 所需结构', () => {
  const c = center();
  const snapshot = { stats: c.rules.stats(), errors: c.rules.listErrors(), rules: c.rules.listRules(), pending: c.rules.listRules('PENDING_REVIEW'), hits: c.rules.listHits(), reads: c.rules.listReads(), conflicts: c.rules.listConflicts() };
  assert.equal(snapshot.rules.length, 22);
  assert.equal(typeof snapshot.stats.active, 'number');
  assert.ok(Array.isArray(snapshot.errors));
});

test('真实 Orchestrator 各阶段读取规则：Planner/Worker/Reviewer/Integrator', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']);
  git(projectRoot, ['config', 'user.name', 'Rules Stage E2E']);
  git(projectRoot, ['config', 'user.email', 'rules@local']);
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-q', '-m', 'base']);
  const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'Rules Stage E2E', rootPath: projectRoot, baseBranch: 'main' });
  const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic',
    providerOverride: 'scripted', requireRealProvider: false, allowScriptedForTests: true,
    maxRepairCycles: 0, engineeringRules: rules,
    payloads: {
      'src/add.js': "'use strict';\nmodule.exports = { add: (a, b) => a + b };\n",
      'src/multiply.js': "'use strict';\nmodule.exports = { multiply: (a, b) => a * b };\n",
    },
  });
  const report = await orchestrator.run(project.id, '实现 src/add.js 与 src/multiply.js 并保证测试通过');
  assert.equal(report.realAi, false);
  const stages = new Set(rules.listReads(200).map((r) => r.stage));
  assert.ok(stages.has('planner'), 'planner must read rules');
  assert.ok(stages.has('worker'), 'worker must read rules');
  assert.ok(stages.has('reviewer'), 'reviewer must read rules');
  assert.ok(stages.has('integrator'), 'integrator must read rules');
  assert.ok(rules.listReads(200).some((r) => r.taskId && r.provider === 'scripted'));
});

test('真实 Orchestrator 链路：ACTIVE 硬规则阻止 Worker 文件修改，禁止进入 Review/Integrator', async () => {
  const dir = tempDir();
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']);
  git(projectRoot, ['config', 'user.name', 'Rules E2E']);
  git(projectRoot, ['config', 'user.email', 'rules@local']);
  git(projectRoot, ['add', '-A']);
  git(projectRoot, ['commit', '-q', '-m', 'base']);
  const store = new StateStore(path.join(dir, 'data'));
  store.load();
  const project = store.createProject({ name: 'Rules E2E', rootPath: projectRoot, baseBranch: 'main' });
  const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  rules.addRule({ name: '禁止修改 src/add.js', content: 'T004 E2E 禁止 Agent 修改 src/add.js', appliesTo: ['worker'], level: 'critical', enforced: true, action: 'block', check: { type: 'forbidden_path', pattern: 'src/add\\.js' } }, 'user');
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir,
    concurrency: 1,
    plannerMode: 'rules',
    reviewerMode: 'deterministic',
    providerOverride: 'scripted',
    requireRealProvider: false,
    allowScriptedForTests: true,
    maxRepairCycles: 0,
    engineeringRules: rules,
    payloads: { 'src/add.js': "'use strict';\nmodule.exports = { add: (a, b) => a + b };\n" },
  });
  const report = await orchestrator.run(project.id, '实现 src/add.js 并补充测试');
  assert.equal(report.realAi, false);
  assert.equal(report.ok, false);
  assert.ok(report.blockedReason || report.tasks.some((t) => t.status === 'Blocked'));
  const task = report.tasks.find((t) => t.role === 'worker');
  assert.ok(task);
  assert.equal(task!.status, 'Blocked');
  const stored = store.getTask(task!.id);
  assert.match(String(stored?.blockedReason || stored?.lastError || ''), /规则|rule|禁止/);
  assert.equal(rules.stats().blocked >= 1, true);
  assert.equal(rules.listErrors().some((e) => e.category === 'rule_violation'), true);
  assert.equal(report.integration?.attempted ?? false, false);
});
