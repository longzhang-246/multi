import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { time } from 'node:console';
import { EngineeringRuleCenter } from '../src/core/engineering-rules';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore, newId, nowIso } from '../src/core/store';
import { ContextManager } from '../src/core/context-manager';
import { WorkspaceManager } from '../src/core/workspace';
import { AgentRuntime } from '../src/core/agent-runtime';
import { tempDir } from './helpers';

function git(root: string, args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
function fixture(dir: string) {
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']); git(projectRoot, ['config', 'user.name', 'T005']); git(projectRoot, ['config', 'user.email', 't005@local']); git(projectRoot, ['add', '-A']); git(projectRoot, ['commit', '-q', '-m', 'base']);
  const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'T005', rootPath: projectRoot, baseBranch: 'main' });
  return { projectRoot, store, project };
}
async function waitApproval(rules: EngineeringRuleCenter) {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const pending = rules.listApprovals().find((a) => a.status === 'pending');
    if (pending) return pending;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('approval not requested');
}

test('Manual 规则：批准后任务继续并留下审批审计', async () => {
  const dir = tempDir(); const { store, project } = fixture(dir);
  const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  const manual = rules.addRule({ name: '人工批准实现', content: '本次修改必须人工批准', appliesTo: ['worker'], level: 'high', enforced: true, requiresApproval: true, check: { type: 'manual' } }, 'user').rule;
  const orchestrator = new AutonomousOrchestrator(store, { baseDir: dir, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted', requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0, engineeringRules: rules, payloads: { 'src/add.js': "'use strict';\nmodule.exports = { add: (a, b) => a + b };\n" } });
  const running = orchestrator.run(project.id, '实现 src/add.js');
  const pending = await waitApproval(rules);
  assert.equal(pending.status, 'pending');
  assert.ok(pending.ruleIds.includes(manual.ruleId));
  const decided = rules.decideApproval(pending.approvalId, 'approve', 'user', '批准测试');
  assert.equal(decided?.status, 'approved');
  const report = await running;
  assert.equal(report.ok, true, report.blockedReason);
  assert.ok(rules.listApprovals().some((a) => a.approvalId === pending.approvalId && a.status === 'approved'));
});

test('Manual 规则：拒绝后任务 Blocked，不执行 Worker', async () => {
  const dir = tempDir(); const { store, project } = fixture(dir);
  const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  rules.addRule({ name: '人工拒绝实现', content: '拒绝本次修改', appliesTo: ['worker'], level: 'critical', enforced: true, requiresApproval: true, action: 'block', check: { type: 'manual' } }, 'user');
  const orchestrator = new AutonomousOrchestrator(store, { baseDir: dir, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted', requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0, engineeringRules: rules, payloads: { 'src/add.js': "'use strict';\nmodule.exports = { add: (a, b) => a + b };\n" } });
  const running = orchestrator.run(project.id, '实现 src/add.js');
  const pending = await waitApproval(rules);
  rules.decideApproval(pending.approvalId, 'deny', 'user', '拒绝测试');
  const report = await running;
  assert.equal(report.ok, false);
  assert.ok(report.tasks.some((t) => t.status === 'Blocked'));
  assert.equal(store.state.runs.length, 0);
});

test('Manual 规则：超时不默认批准', async () => {
  const c = new EngineeringRuleCenter(path.join(tempDir(), 'engineering-rules.json'));
  c.addRule({ name: '超时门', content: '超时必须拒绝', appliesTo: ['worker'], requiresApproval: true, enforced: true, level: 'critical', check: { type: 'manual' } }, 'user');
  const task = { id: newId('task'), projectId: 'p', taskKey: 'k', inputHash: 'h', title: 'x', description: 'x', role: 'worker', status: 'Ready', priority: 1, dependsOn: [], fileClaims: [], acceptance: { file: 'node', args: [], display: 'x' }, provider: 'scripted', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 0, timeoutMs: 1, createdAt: nowIso(), updatedAt: nowIso() } as any;
  const result = await c.awaitManualApproval(task, new AbortController().signal, 80);
  assert.equal(result.approved, false);
  assert.match(String(result.reason), /超时/);
  assert.equal(c.listApprovals().some((a) => a.status === 'expired'), true);
});

test('普通失败自动生成错误草稿并去重/持久化', async () => {
  const dir = tempDir(); const { store, project } = fixture(dir);
  const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  const orchestrator = new AutonomousOrchestrator(store, { baseDir: dir, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted', requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0, engineeringRules: rules });
  const report = await orchestrator.run(project.id, '实现一个不存在的任务');
  assert.equal(report.ok, false);
  const errors = rules.listErrors();
  assert.ok(errors.length >= 1);
  assert.ok(errors.some((e) => e.runId === report.id));
  const reopened = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  assert.equal(reopened.listErrors().length, errors.length);
  const same = rules.recordRunFailure(report);
  assert.ok(same.length >= 1);
  assert.equal(rules.listErrors().filter((e) => e.runId === report.id).length >= 1, true);
});

test('Fixer 规则继承：真实文件修复、二次 Review、最终集成', async () => {
  const dir = tempDir(); const { store, project } = fixture(dir);
  const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  const orchestrator = new AutonomousOrchestrator(store, {
    baseDir: dir, concurrency: 2, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted',
    requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 2, engineeringRules: rules,
    payloads: {
      'src/add.js': "'use strict';\nfunction add(a,b){ const password='admin123'; return eval(`${a}+${b}`); }\nmodule.exports = { add };\n",
      'src/multiply.js': "'use strict';\nmodule.exports = { multiply: (a,b) => a*b };\n",
    },
    fixPayloads: { 'src/add.js': "'use strict';\nfunction add(a,b){ return a+b; }\nmodule.exports = { add };\n" },
  });
  const report = await orchestrator.run(project.id, '实现 src/add.js 的 add 和 src/multiply.js 的 multiply');
  assert.equal(report.ok, true, report.blockedReason);
  const fixer = report.tasks.find((t) => t.role === 'fixer');
  assert.ok(fixer, 'fixer task missing');
  const stored = store.getTask(fixer!.id);
  assert.ok(stored?.ruleIds?.length);
  assert.ok(stored?.ruleContext?.includes('规则') || stored?.ruleContext?.length);
  assert.equal(fs.readFileSync(path.join(project.rootPath, 'src', 'add.js'), 'utf8').includes('eval'), false);
  assert.ok(store.state.testResults.some((t) => t.taskId === fixer!.id && t.passed));
  assert.ok(rules.listReads(200).some((r) => r.taskId === fixer!.id));
});

test('上下文续接继承规则：Task 展开后 ruleIds/ruleContext 保留', async () => {
  const dir = tempDir(); const projectRoot = path.join(dir, 'project'); fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'README.md'), 'ctx'); git(projectRoot, ['init', '-q', '-b', 'main']); git(projectRoot, ['config', 'user.name', 'ctx']); git(projectRoot, ['config', 'user.email', 'ctx@local']); git(projectRoot, ['add', '-A']); git(projectRoot, ['commit', '-qm', 'base']);
  const store = new StateStore(path.join(dir, 'data')); store.load(); const project = store.createProject({ name: 'ctx', rootPath: projectRoot, baseBranch: 'main' });
  const task = { id: newId('task'), projectId: project.id, taskKey: 'ctx', inputHash: 'h', title: 'ctx', description: 'ctx', role: 'worker', status: 'Completed', priority: 1, dependsOn: [], fileClaims: [], acceptance: { file: 'node', args: [], display: 'x' }, provider: 'scripted', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 0, timeoutMs: 1, ruleIds: ['rule-a', 'rule-b'], ruleContext: '[rule-a] A\n[rule-b] B', createdAt: nowIso(), updatedAt: nowIso() } as any;
  store.createTask(task);
  store.addUsage({ id: newId('use'), provider: 'scripted', model: 'scripted', taskId: task.id, runId: 'run-ctx', workerId: 'worker-ctx', inputTokens: 1, outputTokens: 1, totalTokens: 2, calls: 1, usageStatus: 'actual', createdAt: nowIso() });
  const context = new ContextManager(store, { contextLimitTokens: 1 });
  context.observeUsage({ taskId: task.id, usage: { inputTokens: 1, outputTokens: 1 } });
  const handoff = context.list(task.id)[0];
  assert.ok(handoff?.continuationTaskId);
  const continuation = store.getTask(handoff.continuationTaskId as string)!;
  assert.deepEqual(continuation.ruleIds, task.ruleIds);
  assert.equal(continuation.ruleContext, task.ruleContext);
  assert.equal(continuation.parentTaskId, task.id);
});
