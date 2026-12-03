import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { recoverRunnerTrees, runnerTree, snapshot as snapshotTree, verifyRunnerEvidence } from '../../src/core/multi3/runner-delivery';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import { AutoRunner } from '../../src/core/multi3/auto-runner';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { ProjectModeService } from '../../src/core/multi3/project-modes';
import { PlanService } from '../../src/core/multi3/plans';

async function main() {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-auto-runner-'));
  const root=path.join(fixture,'project'); fs.mkdirSync(root);
  const ctx = createMulti3Context(path.join(fixture, 'db.sqlite'), path.join(fixture, 'anchor.json'));
  ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  ctx.db.prepare("INSERT INTO project_meta (project_id,description,status,updated_at) VALUES ('p','','ACTIVE',?)").run(Date.now());
  new ProjectModeService(ctx.db,ctx.approvals).set('p','new');
  for (const [id, role] of [['dev', 'developer'], ['rev', 'reviewer']]) {
    ctx.db.prepare("INSERT INTO agents VALUES (?,?,?,'PENDING','[]')").run(id, id, role);
    ctx.db.prepare('INSERT INTO project_agents VALUES (?,?)').run('p', id);
    new ExamService(ctx.db, ctx.audit).record(id, role === 'developer' ? 'developer' : 'reviewer', ExamService.PASS_ANSWERS);
  }
  const cred = new ExamService(ctx.db, ctx.audit).record('dev', 'developer', ExamService.PASS_ANSWERS , { provider: 'scripted', model: 'fixture', modelVersion: '1' }).credentialId!;
  new AgentProfileService(ctx.db, ctx.audit).save({ agentId: 'dev', credentialId: cred });
  const keys = crypto.generateKeyPairSync('ed25519');
  ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
  ctx.plans.createSession('boss-session', 'boss', Date.now() + 600000);
  ctx.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  const snapshot = { projectId: 'p', requirementVersionId: 'rv', goal: 'goal', tasks: [{ taskKey: 'T', title: 'task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }, { taskKey: 'F', title: 'fail task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }, { taskKey: 'N', title: 'no change task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }, { taskKey: 'TO', title: 'timeout task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }, { taskKey: 'CA', title: 'cancel task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }, { taskKey: 'PA', title: 'parallel A', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }, { taskKey: 'PB', title: 'parallel B', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }], expectedArtifacts: [{ path: 'out.txt', required: true }] };
  ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,?,?,'FROZEN',?)").run(sha256(canonicalJson(snapshot)), canonicalJson(snapshot), Date.now());
  const plans = new PlanService(ctx.db, ctx.audit);
  const proposed = plans.propose('plan', snapshot as any);
  const payload = { approvalId: crypto.randomUUID(), bossId: 'boss', sessionId: 'boss-session', targetType: 'PLAN', targetId: proposed.planVersionId, targetHash: proposed.contentHash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
  ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
  plans.approve(proposed.planVersionId, payload.approvalId); plans.activate(proposed.planVersionId);
  const taskId = (ctx.db.prepare('SELECT id FROM plan_tasks WHERE plan_version_id=?').get(proposed.planVersionId) as any).id;
  ctx.db.prepare("UPDATE plan_tasks SET status='READY' WHERE plan_version_id=?").run(proposed.planVersionId);
  fs.writeFileSync(path.join(root, 'user-wip.txt'), 'uncommitted user work');
  const runner = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', "require('fs').writeFileSync('out.txt','auto evidence')"], verifyCommand: [process.execPath, '-e', "if(!require('fs').existsSync('out.txt'))process.exit(1)"], cwd: root, maxTasks: 1 });
  const success = await runner.runOnce();
  assert.equal(success[0].status, 'COMPLETED');
  assert.ok(success[0].artifacts?.some(item => item.path === 'out.txt'));
  assert.ok(success[0].worktreePath && fs.existsSync(success[0].worktreePath));
  assert.equal(fs.existsSync(path.join(root, 'out.txt')), false, 'original project must remain untouched');
  const resultFile=path.join(success[0].worktreePath!,'out.txt');
  verifyRunnerEvidence(ctx.db,ctx.audit,success[0].runId);
  fs.writeFileSync(resultFile,'changed after completion');
  assert.throws(()=>verifyRunnerEvidence(ctx.db,ctx.audit,success[0].runId),/RUNNER_WORKTREE_DRIFT/);
  fs.writeFileSync(resultFile,'auto evidence');
  verifyRunnerEvidence(ctx.db,ctx.audit,success[0].runId);
  const ignored=path.join(success[0].worktreePath!,'.m3');
  fs.mkdirSync(ignored);
  fs.writeFileSync(path.join(ignored,'output'),'untracked worktree addition');
  assert.throws(()=>verifyRunnerEvidence(ctx.db,ctx.audit,success[0].runId),/RUNNER_WORKTREE_DRIFT/);
  fs.unlinkSync(path.join(ignored,'output')); fs.rmdirSync(ignored);
  console.log('Runner evidence rejected post-check edits and untracked files');

  const completedId = success[0].taskId;
  assert.equal((ctx.db.prepare('SELECT status FROM plan_tasks WHERE id=?').get(completedId) as any).status, 'COMPLETED');
  assert.equal((ctx.db.prepare('SELECT status FROM task_runs WHERE task_id=?').get(completedId) as any).status, 'COMPLETED');
  const failing = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', 'process.exit(3)'], cwd: root, maxTasks: 1 });
  const failed = await failing.runOnce();
  assert.equal(failed[0].status, 'FAILED');
  const failedId = failed[0].taskId;
  if (process.platform==='win32') {
    const old=spawn(process.execPath,['-e','process.exit(0)'],{windowsHide:true});
    const oldPid=old.pid!;
    await once(old,'exit');
    const runId=failed[0].runId;
    const leftover=runnerTree(runId);
    execFileSync('git',['-C',root,'worktree','add','--detach',leftover,'HEAD'],{stdio:'ignore'});
    const evidence=ctx.db.prepare('INSERT INTO task_evidence (id,task_run_id,kind,payload_json,created_at) VALUES (?,?,?,?,?)');
    evidence.run(crypto.randomUUID(),runId,'AUTO_RUNNER_BASELINE',JSON.stringify({
      worktreePath:leftover, ownerPid:oldPid, fencingToken:ctx.db.prepare('SELECT fencing_token FROM task_runs WHERE id=?').get(runId).fencing_token, before:[...snapshotTree(leftover)]
    }),Date.now());
    evidence.run(crypto.randomUUID(),runId,'AUTO_RUNNER_PROCESS',JSON.stringify({state:'RUNNING'}),Date.now());
    recoverRunnerTrees(ctx.db);
    assert.ok(fs.existsSync(leftover),'unknown worker shutdown must retain worktree');
    evidence.run(crypto.randomUUID(),runId,'AUTO_RUNNER_PROCESS',JSON.stringify({state:'CLOSED'}),Date.now());
    const dirty=path.join(leftover,'dirty.txt');
    fs.writeFileSync(dirty,'preserve');
    recoverRunnerTrees(ctx.db);
    assert.equal(fs.readFileSync(dirty,'utf8'),'preserve');
    fs.unlinkSync(dirty);
    recoverRunnerTrees(ctx.db);
    recoverRunnerTrees(ctx.db);
    assert.equal(fs.existsSync(leftover),false,'closed clean worktree removed idempotently');
    console.log(JSON.stringify({recoveryFixture:true,deadOwnerPid:oldPid,dirtyPreserved:true,cleanRemoved:true}));
    execFileSync('git',['-C',root,'worktree','add','--detach',leftover,'HEAD'],{stdio:'ignore'});
    const originalHash=sha256(fs.readFileSync(path.join(root,'user-wip.txt')));
    const records=fs.mkdtempSync(path.join(os.tmpdir(),'m3-active-worker-'));
    const script=path.resolve(__dirname,'../../../scripts/test-auto-runner-process-tree.js');
    const owner=spawn(process.execPath,[script,'owner',records,'forced'],{cwd:leftover,stdio:'ignore',windowsHide:true});
    const exited=once(owner,'exit');
    const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
    const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return false;throw error;}};
    const names=['launcher','worker','grand','job'];
    let processIds:number[]=[];
    try {
      for(let i=0;i<200&&!names.every(name=>fs.existsSync(path.join(records,name)));i++) await sleep(25);
      const [launcherPid,workerPid,grandPid]=names.slice(0,3).map(name=>Number(fs.readFileSync(path.join(records,name),'utf8')));
      processIds=[launcherPid,workerPid,grandPid];
      assert.ok(processIds.every(alive));
      const jobName=fs.readFileSync(path.join(records,'job'),'utf8');
      ctx.db.prepare("UPDATE task_evidence SET payload_json=? WHERE task_run_id=? AND kind='AUTO_RUNNER_BASELINE'").run(JSON.stringify({
        worktreePath:leftover,ownerPid:owner.pid,leaseExpiresAt:Date.now()-1,
        fencingToken:ctx.db.prepare('SELECT fencing_token FROM task_runs WHERE id=?').get(runId).fencing_token,before:[...snapshotTree(leftover)],
      }),runId);
      evidence.run(crypto.randomUUID(),runId,'AUTO_RUNNER_PROCESS',JSON.stringify({state:'RUNNING',pid:launcherPid,jobName}),Date.now());
      recoverRunnerTrees(ctx.db,ctx.audit);
      assert.ok(fs.existsSync(leftover),'live process tree must inhibit cleanup');
      owner.kill('SIGKILL'); await exited;
      for(let i=0;i<200&&processIds.some(alive);i++) await sleep(25);
      assert.deepEqual(processIds.filter(alive),[]);
      const base=path.resolve(__dirname,'../../src/core/multi3');
      const restart=spawn(process.execPath,['-e',
        "const [base,file,anchor]=process.argv.slice(1);const db=require(base+'/db').openMulti3Db(file);const audit=new (require(base+'/audit').AuditLog)(db,anchor);require(base+'/runner-delivery').recoverRunnerTrees(db,{append(event){audit.append(event);if(event.action==='AUTO_RUNNER_RECOVERY_REMOVE_REQUESTED')process.abort();}});",
        base,ctx.db.name,path.join(fixture,'anchor.json')],{stdio:'ignore',windowsHide:true});
      const [restartExit]=await once(restart,'exit');
      assert.notEqual(restartExit,0,'recovery process must be interrupted after journaling');
      assert.ok(fs.existsSync(leftover));
      assert.ok(ctx.db.prepare("SELECT 1 FROM audit_events WHERE correlation_id=? AND action='AUTO_RUNNER_RECOVERY_REMOVE_REQUESTED'").get(runId));
      recoverRunnerTrees(ctx.db,ctx.audit);
      recoverRunnerTrees(ctx.db,ctx.audit);
      assert.ok(!fs.existsSync(leftover),'expired clean tree must be removed after job exits');
      assert.ok(ctx.db.prepare("SELECT 1 FROM audit_events WHERE correlation_id=? AND action='AUTO_RUNNER_RECOVERY_REMOVED'").get(runId));
      assert.equal(sha256(fs.readFileSync(path.join(root,'user-wip.txt'))),originalHash);
      console.log(JSON.stringify({originalHash,actualCrashRecovery:true,ownerPid:owner.pid,processIds,jobName,recoveryCrashPid:restart.pid,recoveryCrashExit:restartExit,remaining:[],worktreeRemoved:true}));
    } finally { if (owner.pid&&alive(owner.pid)) owner.kill(); }

  }

  assert.equal((ctx.db.prepare('SELECT status FROM plan_tasks WHERE id=?').get(failedId) as any).status, 'FAILED');
  const noChange = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', 'process.exit(0)'], cwd: root, maxTasks: 1 });
  const noChanged = await noChange.runOnce();
  assert.equal(noChanged[0].status, 'FAILED');
  assert.equal(fs.existsSync(path.join(root, 'out.txt')), false, 'failed task must not modify original project');
  assert.match(String(noChanged[0].error), /AUTO_RUNNER_NO_FILE_CHANGES/);
  const timeout = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', 'setInterval(()=>{},1000)'], cwd: root, maxTasks: 1, taskTimeoutMs: 300 });
  const timedOut = await timeout.runOnce();
  assert.equal(timedOut[0].status, 'FAILED');
  assert.match(String(timedOut[0].error), /AUTO_RUNNER_TIMEOUT/);
  const timeoutRun = ctx.db.prepare('SELECT id FROM task_runs WHERE task_id=? ORDER BY rowid DESC LIMIT 1').get(timedOut[0].taskId) as any;
  assert.equal(fs.existsSync(path.join(os.tmpdir(), 'm3-auto-worktrees', timeoutRun.id)), false, 'timeout worktree must be removed');
  const cancelController = new AbortController();
  setTimeout(() => cancelController.abort(), 150);
  const cancelled = await new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', 'setInterval(()=>{},1000)'], cwd: root, maxTasks: 1, taskTimeoutMs: 5000 }).runOnce(cancelController.signal);
  assert.equal(cancelled[0].status, 'FAILED');
  assert.match(String(cancelled[0].error), /AUTO_RUNNER_ABORTED/);
  const parallel = await new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', "require('fs').writeFileSync('out2.txt','parallel')"], cwd: root, maxTasks: 2 }).runOnce();
  assert.equal(parallel.length, 2);
  assert.ok(parallel.every(item => item.status === 'COMPLETED'));
  assert.equal(new Set(parallel.map(item => item.worktreePath)).size, 2);
  assert.equal(fs.existsSync(path.join(root, 'out2.txt')), false);
  assert.equal(fs.readFileSync(path.join(root, 'user-wip.txt'), 'utf8'), 'uncommitted user work', 'user WIP must be preserved');
  const imported=path.join(fixture,'imported'); fs.mkdirSync(imported);
  fs.writeFileSync(path.join(imported,'user.txt'),'existing data');
  const importedId=ctx.projects.create('Imported',imported);
  const modes=new ProjectModeService(ctx.db,ctx.approvals);
  assert.equal(modes.get(importedId).mode,'analyze');
  assert.throws(()=>modes.assertExternalCommandAllowed(importedId),/REQUIRES_ISOLATED_WRITER/);
  assert.throws(()=>modes.set(importedId,'new'),/PROJECT_NEW_MODE_FORBIDDEN/);
  assert.equal(fs.readFileSync(path.join(imported,'user.txt'),'utf8'),'existing data');
  console.log('Imported directory denied before external command dispatch');
  console.log(JSON.stringify({ ok: true, task: 'COMPLETED', failed: 'FAILED', ticks: success, failure: failed }, null, 2));
  ctx.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
