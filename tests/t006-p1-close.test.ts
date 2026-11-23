import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { BudgetManager } from '../src/core/budget-manager';
import { EngineeringRuleCenter } from '../src/core/engineering-rules';
import { AutonomousOrchestrator } from '../src/core/orchestrator';
import { StateStore, newId, nowIso } from '../src/core/store';
import { tempDir, makeTask } from './helpers';

function budget(store: StateStore) {
  return new BudgetManager(store, {
    enabled: true, dailyCalls: 100, dailyCostUsd: 5, maxCallsPerTask: 20, maxCostPerTask: 2,
    maxInputTokens: 100, maxOutputTokens: 100, blockUnknownPrice: true,
  }, () => new Date(), () => 0.1);
}
function manualTask(store: StateStore, projectId: string, suffix: string, parentTaskId?: string) {
  return store.createTask(makeTask(projectId, { taskKey: `manual-${suffix}`, role: 'worker', status: 'Ready', parentTaskId } as any));
}

test('P1-01: 父子/多次续接共享任务预算，父费用阻止子 Worker', () => {
  const dir = tempDir(); const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'budget', rootPath: dir, baseBranch: 'main' });
  const parent = manualTask(store, project.id, 'parent');
  const child = manualTask(store, project.id, 'child', parent.id);
  const grandchild = manualTask(store, project.id, 'grandchild', child.id);
  store.addUsage({ id: newId('use'), provider: 'deepseek', model: 'deepseek-chat', taskId: parent.id, inputTokens: 100, outputTokens: 100, totalTokens: 200, costUsd: 1.5, calls: 1, usageStatus: 'actual', createdAt: nowIso() });
  store.addUsage({ id: newId('use'), provider: 'deepseek', model: 'deepseek-chat', taskId: child.id, inputTokens: 100, outputTokens: 100, totalTokens: 200, costUsd: 0.4, calls: 1, usageStatus: 'actual', createdAt: nowIso() });
  const manager = budget(store);
  assert.equal(manager.taskUsage(grandchild.id).costUsd, 1.9);
  assert.throws(() => manager.preflightCall({ provider: 'deepseek', taskId: grandchild.id, model: 'deepseek-chat' }), /预算|费用|上限|cost|budget/i);
  const reloadedStore = new StateStore(path.join(dir, 'data')); reloadedStore.load(); const reloaded = budget(reloadedStore);
  assert.equal(reloaded.taskUsage(grandchild.id).costUsd, 1.9);
  assert.throws(() => reloaded.preflightCall({ provider: 'deepseek', taskId: grandchild.id, model: 'deepseek-chat' }), /预算|费用|上限|cost|budget/i);
});

test('P1-01: Usage/Cost 账本幂等，重复 requestId/attemptId 不重复计费', () => {
  const dir = tempDir(); const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'ledger', rootPath: dir, baseBranch: 'main' });
  const task = manualTask(store, project.id, 'ledger');
  const manager = budget(store);
  const input = { provider: 'deepseek' as const, taskId: task.id, model: 'deepseek-chat', requestId: 'r1', attemptId: 'a1', purpose: 'worker', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.25, calls: 1 } };
  const first = manager.record(input);
  const second = manager.record(input);
  assert.equal(first.id, second.id);
  assert.equal(store.state.usage.filter((u) => u.requestId === 'r1').length, 1);
  assert.equal(manager.taskUsage(task.id).costUsd, 0.25);
});

test('P1-03: 父审批 approved 可继承，且 scope 变化/denied/expired 不会误放行', async () => {
  const dir = tempDir(); const file = path.join(dir, 'engineering-rules.json');
  const rules = new EngineeringRuleCenter(file);
  const rule = rules.addRule({ name: '人工门', content: '必须人工批准', appliesTo: ['worker'], requiresApproval: true, enforced: true, level: 'high', check: { type: 'manual' } }, 'user').rule;
  const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'approval', rootPath: dir, baseBranch: 'main' });
  const parent = manualTask(store, project.id, 'ap');
  const pending = rules.awaitManualApproval(parent, new AbortController().signal, 2000);
  let approval;
  for (let i = 0; i < 40; i++) { approval = rules.listApprovals().find((a) => a.status === 'pending'); if (approval) break; await new Promise((r) => setTimeout(r, 25)); }
  assert.ok(approval);
  const child = manualTask(store, project.id, 'child', parent.id);
  const childWaiting = rules.awaitManualApproval(child, new AbortController().signal, 2000);
  rules.decideApproval(approval!.approvalId, 'approve', 'user', 'ok');
  assert.equal((await pending).approved, true);
  assert.equal((await childWaiting).approved, true);
  assert.equal(rules.listApprovals().length, 1, 'child must reuse parent approval');
  assert.ok(rules.listApprovals()[0].continuationTaskIds?.includes(child.id));

  rules.addRule({ name: '新增高风险范围', content: '新增高风险操作', appliesTo: ['worker'], requiresApproval: true, enforced: true, level: 'critical', check: { type: 'manual' } }, 'user');
  const scopedChild = manualTask(store, project.id, 'scope-child', parent.id);
  const scopePromise = rules.awaitManualApproval(scopedChild, new AbortController().signal, 200);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(rules.listApprovals().filter((a) => a.status === 'pending').length, 1, 'scope change must request approval');
  const scopeApproval = rules.listApprovals().find((a) => a.status === 'pending');
  rules.decideApproval(scopeApproval!.approvalId, 'deny', 'user', 'scope denied');
  assert.equal((await scopePromise).approved, false);

  const deniedCenter = new EngineeringRuleCenter(path.join(tempDir(), 'engineering-rules.json'));
  deniedCenter.addRule({ name: '拒绝门', content: '拒绝', appliesTo: ['worker'], requiresApproval: true, enforced: true, level: 'high', check: { type: 'manual' } }, 'user');
  const parent2 = manualTask(store, project.id, 'deny');
  const p2 = deniedCenter.awaitManualApproval(parent2, new AbortController().signal, 500);
  let d2; for (let i = 0; i < 40; i++) { d2 = deniedCenter.listApprovals().find((a) => a.status === 'pending'); if (d2) break; await new Promise((r) => setTimeout(r, 20)); }
  deniedCenter.decideApproval(d2!.approvalId, 'deny', 'user', 'no');
  assert.equal((await p2).approved, false);
  const child2 = manualTask(store, project.id, 'deny-child', parent2.id);
  const deniedChild = await deniedCenter.awaitManualApproval(child2, new AbortController().signal, 150);
  assert.equal(deniedChild.approved, false);
  assert.equal(deniedCenter.listApprovals().length, 1);
});

test('P1-03: 父审批 expired 后子任务重新申请，不继承批准', async () => {
  const dir = tempDir(); const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
  rules.addRule({ name: '过期门', content: '过期', appliesTo: ['worker'], requiresApproval: true, enforced: true, level: 'high', check: { type: 'manual' } }, 'user');
  const store = new StateStore(path.join(dir, 'data')); store.load();
  const project = store.createProject({ name: 'expire', rootPath: dir, baseBranch: 'main' });
  const parent = manualTask(store, project.id, 'exp');
  const expired = await rules.awaitManualApproval(parent, new AbortController().signal, 40);
  assert.equal(expired.approved, false);
  assert.equal(rules.listApprovals()[0].status, 'expired');
  const child = manualTask(store, project.id, 'exp-child', parent.id);
  const childPending = rules.awaitManualApproval(child, new AbortController().signal, 250);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(rules.listApprovals().length, 2, 'expired parent must not be inherited');
  const childApproval = rules.listApprovals().find((a) => a.status === 'pending');
  assert.ok(childApproval);
  rules.decideApproval(childApproval!.approvalId, 'approve', 'user', 'renewed');
  assert.equal((await childPending).approved, true);
});

test('P1-02: 服务强杀重启后 Runner 恢复 Pending Approval 并只执行一次', async () => {
  const fs = require('node:fs');
  const { spawn, execFileSync } = require('node:child_process');
  const dir = tempDir();
  const dataDir = path.join(dir, 'data');
  const projectRoot = path.join(dir, 'project'); fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true }); fs.mkdirSync(path.join(projectRoot, 'tests'), { recursive: true }); fs.writeFileSync(path.join(projectRoot, 'README.md'), 'restart'); fs.writeFileSync(path.join(projectRoot, 'tests', 'smoke.test.js'), "'use strict';\nconst test=require('node:test');\nconst assert=require('node:assert/strict');\nconst {add}=require('../src/add');\ntest('add',()=>assert.equal(add(1,2),3));\n");
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: projectRoot }); execFileSync('git', ['config', 'user.name', 'restart'], { cwd: projectRoot }); execFileSync('git', ['config', 'user.email', 'restart@local'], { cwd: projectRoot }); execFileSync('git', ['add', '-A'], { cwd: projectRoot }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: projectRoot });
  const store = new StateStore(dataDir); store.load(); const project = store.createProject({ name: 'restart', rootPath: projectRoot, baseBranch: 'main' });
  const rules = new EngineeringRuleCenter(path.join(dataDir, 'engineering-rules.json'));
  rules.addRule({ name: '重启人工审批', content: '重启后仍需批准', appliesTo: ['worker'], requiresApproval: true, enforced: true, level: 'critical', check: { type: 'manual' } }, 'user');
  const serverFile = path.join(dir, 'server.js');
  fs.writeFileSync(serverFile, `const fs=require('fs');const {startServer}=require(${JSON.stringify(path.join(process.cwd(),'dist','src','server.js'))});(async()=>{const s=await startServer({port:0,baseDir:${JSON.stringify(dir)},dataDir:${JSON.stringify(dataDir)},allowScriptedOrchestrator:true});fs.writeFileSync(${JSON.stringify(path.join(dir,'ready.json'))},JSON.stringify({url:s.url}));process.on('SIGTERM',async()=>{await s.close();process.exit(0)});})();`, 'utf8');
  async function start() { fs.rmSync(path.join(dir,'ready.json'),{force:true}); const child=spawn(process.execPath,[serverFile],{stdio:'ignore',windowsHide:true}); for(let i=0;i<100;i++){if(fs.existsSync(path.join(dir,'ready.json'))){const state=JSON.parse(fs.readFileSync(path.join(dir,'ready.json'),'utf8'));return {child,url:state.url};}await new Promise(r=>setTimeout(r,50));} throw new Error('server start timeout'); }
  const kill=(child:any)=>{try{execFileSync('taskkill',['/PID',String(child.pid),'/T','/F'],{stdio:'ignore'});}catch{}};
  let first:any, second:any;
  try {
    first=await start();
    const created:any=await (await fetch(`${first.url}/api/orchestrator/runs`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:project.id,goal:'实现 src/add.js',testMode:true,plannerMode:'rules',reviewerMode:'deterministic',payloads:{'src/add.js':"'use strict';\nmodule.exports={add:(a,b)=>a+b};\n"}})})).json();
    assert.equal(created.runId !== undefined, true);
    let pending:any;
    for(let i=0;i<100;i++){const snap=await (await fetch(`${first.url}/api/rules/approvals`)).json() as any;pending=(snap.approvals||[]).find((a:any)=>a.status==='pending');if(pending)break;await new Promise(r=>setTimeout(r,50));}
    assert.ok(pending,'pending approval missing before restart');
    kill(first.child); first=null;
    await new Promise(r=>setTimeout(r,300));
    second=await start();
    const restored:any=await (await fetch(`${second.url}/api/rules/approvals`)).json() as any;
    assert.equal(restored.approvals.filter((a:any)=>a.approvalId===pending.approvalId).length,1);
    const before=await (await fetch(`${second.url}/api/orchestrator/runs/${created.runId}`)).json() as any;
    assert.ok(['interrupted','running','queued'].includes(before.run.status));
    const decided:any=await (await fetch(`${second.url}/api/rules/approvals/${pending.approvalId}/approve`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({actor:'user',note:'restart approve'})})).json();
    assert.equal(decided.approval.status,'approved');
    const recovered=await (await fetch(`${second.url}/api/orchestrator/runs/${created.runId}/recover`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({confirm:true})})).json() as any;
    assert.ok([202,200].includes(recovered && 202), JSON.stringify(recovered));
    let final:any;
    for(let i=0;i<200;i++){final=await (await fetch(`${second.url}/api/orchestrator/runs/${created.runId}`)).json();if(['completed','failed','cancelled','timed_out'].includes(final.run.status))break;await new Promise(r=>setTimeout(r,100));}
    const finalState=await (await fetch(`${second.url}/api/state`)).json() as any;
    const finalWorkers=await (await fetch(`${second.url}/api/workers`)).json() as any;
    assert.equal(final.run.status,'completed',JSON.stringify(final.run.events));
    const taskId=finalState.tasks?.find((t:any)=>t.role==='worker')?.id;
    const persistedRuns=(finalState.runs||[]).filter((run:any)=>run.taskId===taskId);
    assert.equal(persistedRuns.length,1,'recovered task must execute exactly one Run');
    const approvals=await (await fetch(`${second.url}/api/rules/approvals`)).json() as any;
    assert.equal(approvals.approvals.filter((a:any)=>a.status==='pending').length,0);
  } finally { if(first&&first.child)kill(first.child); if(second&&second.child)kill(second.child); fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}); }
});

test('P1-03 E2E: 父任务批准后续接 Worker 继承审批，不重复审批', async () => {
  process.env.MDC_SCRIPTED_TOKENS = '8000';
  try {
    const dir = tempDir();
    const projectRoot = path.join(dir, 'project'); fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true }); fs.mkdirSync(path.join(projectRoot, 'tests'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, 'README.md'), 'approval-cont');
    fs.writeFileSync(path.join(projectRoot, 'tests', 'smoke.test.js'), "'use strict';\nconst test=require('node:test');\nconst assert=require('node:assert/strict');\nconst {add}=require('../src/add');\ntest('add',()=>assert.equal(add(1,2),3));\n");
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: projectRoot }); execFileSync('git', ['config', 'user.name', 'ap'], { cwd: projectRoot }); execFileSync('git', ['config', 'user.email', 'ap@local'], { cwd: projectRoot }); execFileSync('git', ['add', '-A'], { cwd: projectRoot }); execFileSync('git', ['commit', '-qm', 'base'], { cwd: projectRoot });
    const store = new StateStore(path.join(dir, 'data')); store.load(); const project = store.createProject({ name: 'ap', rootPath: projectRoot, baseBranch: 'main' });
    const rules = new EngineeringRuleCenter(path.join(dir, 'engineering-rules.json'));
    rules.addRule({ name: '续接审批', content: '续接需审批', appliesTo: ['worker'], requiresApproval: true, enforced: true, level: 'critical', check: { type: 'manual' } }, 'user');
    const orchestrator = new AutonomousOrchestrator(store, {
      baseDir: dir, concurrency: 1, workerMode: true, plannerMode: 'rules', reviewerMode: 'deterministic', providerOverride: 'scripted',
      requireRealProvider: false, allowScriptedForTests: true, maxRepairCycles: 0, engineeringRules: rules, contextLimitTokens: 10000,
      payloads: { 'src/add.js': "'use strict';\nmodule.exports={add:(a,b)=>a+b};\n" },
    } as any);
    const running = orchestrator.run(project.id, '实现 src/add.js');
    let approval:any;
    for (let i=0;i<100;i++){approval=rules.listApprovals().find((a:any)=>a.status==='pending');if(approval)break;await new Promise(r=>setTimeout(r,50));}
    assert.ok(approval);
    rules.decideApproval(approval.approvalId,'approve','user','parent approved');
    const report = await running;
    const continuation = store.state.tasks.find((t:any)=>t.parentTaskId);
    assert.ok(continuation, 'continuation missing');
    assert.ok(continuation!.ruleIds?.length);
    assert.equal(rules.listApprovals().length,1,'continuation must reuse parent approval');
    assert.ok(rules.listApprovals()[0].continuationTaskIds?.includes(continuation!.id));
    assert.equal(report.realAi,false);
  } finally { delete process.env.MDC_SCRIPTED_TOKENS; }
});


