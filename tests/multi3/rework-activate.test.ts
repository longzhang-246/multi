import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import { Multi3Api } from '../../src/core/multi3/api';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { PlanService } from '../../src/core/multi3/plans';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-rework-activate-'));
  const ctx = createMulti3Context(path.join(root, 'db.sqlite'), path.join(root, 'anchor.json'));
  ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  for (const [id, role] of [['dev', 'developer'], ['rev', 'reviewer']]) {
    ctx.db.prepare("INSERT INTO agents VALUES (?,?,?,'PENDING','[]')").run(id, id, role);
    ctx.db.prepare('INSERT INTO project_agents VALUES (?,?)').run('p', id);
  }
  new ExamService(ctx.db, ctx.audit).record('dev', 'developer', ExamService.PASS_ANSWERS);
  const keys = crypto.generateKeyPairSync('ed25519');
  ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
  ctx.plans.createSession('boss-session', 'boss', Date.now() + 600000);
  const approve = (planVersionId: string, contentHash: string) => {
    const payload = { approvalId: crypto.randomUUID(), bossId: 'boss', sessionId: 'boss-session', targetType: 'PLAN', targetId: planVersionId, targetHash: contentHash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
    ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
    ctx.plans.approve(planVersionId, payload.approvalId);
    ctx.plans.activate(planVersionId);
    return payload.approvalId;
  };
  const snapshot = { projectId: 'p', requirementVersionId: 'rv', goal: 'goal', tasks: [{ taskKey: 'T', title: 'task', ownerAgentId: 'dev', dependsOn: [], acceptance: ['ok'], outputArtifacts: [] }], expectedArtifacts: [{ path: 'out.txt', required: true }] };
  ctx.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,?,?,'FROZEN',?)").run(sha256(canonicalJson(snapshot)), canonicalJson(snapshot), Date.now());
  const plans = new PlanService(ctx.db, ctx.audit);
  const proposed = plans.propose('plan', snapshot as any);
  approve(proposed.planVersionId, proposed.contentHash);
  const task = ctx.db.prepare("SELECT id FROM plan_tasks WHERE plan_version_id=?").get(proposed.planVersionId) as any;
  const cred = new ExamService(ctx.db, ctx.audit).record('rev', 'reviewer', ExamService.PASS_ANSWERS , { provider: 'scripted', model: 'fixture', modelVersion: '1' }).credentialId!;
  new AgentProfileService(ctx.db, ctx.audit).save({ agentId: 'rev', credentialId: cred });
  ctx.db.prepare("INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES ('run',?,1,'COMPLETED','dev',1,'rework-run',?)").run(task.id, Date.now());
  ctx.reviews.assign(proposed.planVersionId, task.id, 'rev');
  ctx.reviews.submit('run', 'rev', 'CHANGES_REQUESTED', [{ message: 'fix the bug' }]);
  const rework = ctx.db.prepare("SELECT id FROM rework_requests WHERE status='OPEN'").get() as any;
  const api = new Multi3Api(ctx);
  const planResponse = api.handle({ method: 'POST', pathname: `/api/v3/rework-requests/${rework.id}/plan`, body: {}, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } });
  assert.equal(planResponse.status, 201, JSON.stringify(planResponse));
  const newPlanVersionId = planResponse.body.planVersionId;
  assert.ok((ctx.db.prepare("SELECT COUNT(*) AS n FROM plan_tasks WHERE plan_version_id=? AND title LIKE '返工：%'").get(newPlanVersionId) as any).n > 0);
  const newPlan = ctx.db.prepare('SELECT content_hash FROM plan_versions WHERE id=?').get(newPlanVersionId) as any;
  const approvalId = (() => {
    const payload = { approvalId: crypto.randomUUID(), bossId: 'boss', sessionId: 'boss-session', targetType: 'PLAN', targetId: newPlanVersionId, targetHash: newPlan.content_hash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
    ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
    return payload.approvalId;
  })();
  const activateResponse = api.handle({ method: 'POST', pathname: `/api/v3/rework-requests/${rework.id}/activate`, body: { approvalId }, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } });
  assert.equal(activateResponse.status, 200, JSON.stringify(activateResponse));
  assert.equal((ctx.db.prepare('SELECT status FROM rework_requests WHERE id=?').get(rework.id) as any).status, 'CLOSED');
  assert.equal((ctx.db.prepare('SELECT status FROM plan_versions WHERE id=?').get(newPlanVersionId) as any).status, 'ACTIVE');
  console.log(JSON.stringify({ ok: true, rework: 'CLOSED', plan: 'ACTIVE', newPlanVersionId }, null, 2));
  ctx.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
