import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EngineeringRuleCenter } from '../src/core/engineering-rules';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore } from '../src/core/store';
import { Provider, ProviderRunContext, ProviderResult, Task } from '../src/core/types';
import { tempDir } from './helpers';

function git(root: string, args: string[]) { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function fixture(dir: string) {
  const projectRoot = path.join(dir, 'project');
  fs.cpSync(path.join(process.cwd(), 'test-projects', 'autonomous-calc'), projectRoot, { recursive: true });
  git(projectRoot, ['init', '-q', '-b', 'main']); git(projectRoot, ['config', 'user.name', 'T006']); git(projectRoot, ['config', 'user.email', 't006@local']); git(projectRoot, ['add', '-A']); git(projectRoot, ['commit', '-q', '-m', 'base']);
  const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'T006', rootPath: projectRoot, baseBranch: 'main' });
  return { projectRoot, store, project };
}

class UsageProvider implements Provider {
  readonly id = 'usage'; readonly kind = 'deepseek' as const;
  async health() { return { id: this.id, kind: this.kind, available: true, authenticated: true, reason: 'test' }; }
  async run(ctx: ProviderRunContext): Promise<ProviderResult> {
    const files = ctx.task.payload?.files || [];
    for (const file of files) await ctx.tools.writeFile(file.path, file.content);
    ctx.reportUsage?.({ inputTokens: 8000, outputTokens: 1000, calls: 1 });
    return { ok: true, summary: 'usage worker', files: files.map((f) => f.path), usage: { inputTokens: 8000, outputTokens: 1000, calls: 1 } } as any;
  }
}

test('P0/P1 缺陷门禁：未验证缺陷阻断新 Run，验证后放行', async () => {
  const dir = tempDir(); const { store, project } = fixture(dir);
  const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  const defect = rules.addDefect({ title: 'P1 严重缺陷', description: '未关闭缺陷', severity: 'P1', projectId: project.id, rootCause: '测试' });
  const make = () => new AutonomousOrchestrator(store, {
    baseDir: dir, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted',
    requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0, engineeringRules: rules,
    payloads: { 'src/add.js': "'use strict';\nmodule.exports = { add: (a,b) => a+b };\n", 'src/multiply.js': "'use strict';\nmodule.exports = { multiply: (a,b) => a*b };\n" },
  });
  const blocked = await make().run(project.id, '实现 src/add.js 与 src/multiply.js');
  assert.equal(blocked.ok, false);
  assert.match(String(blocked.blockedReason), /缺陷/);
  assert.equal(store.state.runs.length, 0);
  assert.equal(rules.defectGate(project.id).blocked, true);
  rules.updateDefect(defect.defectId, { status: 'verified', resolution: '修复并验证' });
  assert.equal(rules.defectGate(project.id).blocked, false);
  const allowed = await make().run(project.id, '实现 src/add.js 与 src/multiply.js');
  assert.equal(allowed.ok, true, allowed.blockedReason);
});

test('结构化错误字段：失败 Run 记录 errorCode/stage/run/task 证据', async () => {
  const dir = tempDir(); const { store, project } = fixture(dir);
  const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  const orchestrator = new AutonomousOrchestrator(store, { baseDir: dir, concurrency: 1, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted', requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0, engineeringRules: rules });
  const report = await orchestrator.run(project.id, '实现缺失 payload 的任务');
  assert.equal(report.ok, false);
  const errors = rules.listErrors();
  assert.ok(errors.length > 0);
  assert.ok(errors.every((e) => Boolean(e.errorCode)));
  assert.ok(errors.some((e) => e.stage));
  assert.ok(errors.some((e) => e.runId === report.id));
});


test('WorkerSupervisor 续接：usage 触发续接任务并继承规则/Usage', async () => {
  process.env.MDC_SCRIPTED_TOKENS = '9000';
  try {
    const dir = tempDir(); const { store, project } = fixture(dir);
    const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
    rules.addRule({ name: '续接规则', content: '续接必须继承规则', appliesTo: ['worker'], level: 'high', enforced: true, action: 'warn', check: { type: 'manual' } }, 'user');
    const orchestrator = new AutonomousOrchestrator(store, {
      baseDir: dir, concurrency: 1, workerMode: true, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted',
      requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0, engineeringRules: rules, contextLimitTokens: 10000,
      payloads: { 'src/add.js': "'use strict';\nmodule.exports = { add: (a,b) => a+b };\n", 'src/multiply.js': "'use strict';\nmodule.exports = { multiply: (a,b) => a*b };\n" },
    } as any);
    const report = await orchestrator.run(project.id, '实现 src/add.js 与 src/multiply.js');
    const continuation = store.state.tasks.find((task: any) => task.parentTaskId && task.status !== 'Cancelled');
    assert.ok(continuation, 'continuation task missing');
    assert.ok(continuation!.ruleIds && continuation!.ruleIds.length);
    assert.ok(store.state.usage.reduce((n: number, u: any) => n + (u.totalTokens || 0), 0) > 0);
    assert.ok(rules.listReads(300).some((r) => r.taskId === continuation!.id));
    assert.equal(report.realAi, false);
  } finally {
    delete process.env.MDC_SCRIPTED_TOKENS;
  }
});
