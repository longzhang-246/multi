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
import { PlanService } from '../../src/core/multi3/plans';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-auto-runner-'));
  const ctx = createMulti3Context(path.join(root, 'db.sqlite'), path.join(root, 'anchor.json'));
  ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  ctx.db.prepare("INSERT INTO project_meta (project_id,description,status,updated_at) VALUES ('p','','ACTIVE',?)").run(Date.now());
  ctx.db.prepare("INSERT INTO project_modes (project_id,mode,baseline_json,approval_id,updated_at) VALUES ('p','new','{}',NULL,?)").run(Date.now());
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
  const snapshot = { projectId: 'p', requirementVersionId: 'rv', goal: 'goal', tasks: [{ taskKey: 'T', title: 'task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }, { taskKey: 'F', title: 'fail task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }, { taskKey: 'N', title: 'no change task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }], expectedArtifacts: [{ path: 'out.txt', required: true }] };
  ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,?,?,'FROZEN',?)").run(sha256(canonicalJson(snapshot)), canonicalJson(snapshot), Date.now());
  const plans = new PlanService(ctx.db, ctx.audit);
  const proposed = plans.propose('plan', snapshot as any);
  const payload = { approvalId: crypto.randomUUID(), bossId: 'boss', sessionId: 'boss-session', targetType: 'PLAN', targetId: proposed.planVersionId, targetHash: proposed.contentHash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
  ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
  plans.approve(proposed.planVersionId, payload.approvalId); plans.activate(proposed.planVersionId);
  const taskId = (ctx.db.prepare('SELECT id FROM plan_tasks WHERE plan_version_id=?').get(proposed.planVersionId) as any).id;
  ctx.db.prepare("UPDATE plan_tasks SET status='READY' WHERE plan_version_id=?").run(proposed.planVersionId);
  const runner = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', "require('fs').writeFileSync('out.txt','auto evidence')"], verifyCommand: [process.execPath, '-e', "if(!require('fs').existsSync('out.txt'))process.exit(1)"], cwd: root, maxTasks: 1 });
  const success = await runner.runOnce();
  assert.equal(success[0].status, 'COMPLETED');
  assert.ok(success[0].artifacts?.some(item => item.path === 'out.txt'));
  const completedId = success[0].taskId;
  assert.equal((ctx.db.prepare('SELECT status FROM plan_tasks WHERE id=?').get(completedId) as any).status, 'COMPLETED');
  assert.equal((ctx.db.prepare('SELECT status FROM task_runs WHERE task_id=?').get(completedId) as any).status, 'COMPLETED');
  const failing = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', 'process.exit(3)'], cwd: root, maxTasks: 1 });
  const failed = await failing.runOnce();
  assert.equal(failed[0].status, 'FAILED');
  const failedId = failed[0].taskId;
  assert.equal((ctx.db.prepare('SELECT status FROM plan_tasks WHERE id=?').get(failedId) as any).status, 'FAILED');
  const noChange = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command: [process.execPath, '-e', 'process.exit(0)'], cwd: root, maxTasks: 1 });
  const noChanged = await noChange.runOnce();
  assert.equal(noChanged[0].status, 'FAILED');
  assert.match(String(noChanged[0].error), /AUTO_RUNNER_NO_FILE_CHANGES/);
  console.log(JSON.stringify({ ok: true, task: 'COMPLETED', failed: 'FAILED', ticks: success, failure: failed }, null, 2));
  ctx.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
