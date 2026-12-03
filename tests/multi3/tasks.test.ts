import assert from 'node:assert/strict';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { ExamService } from '../../src/core/multi3/governance';
import { canonicalJson, openMulti3Db } from '../../src/core/multi3/db';
import { PlanService } from '../../src/core/multi3/plans';
import { ReviewService, TaskScheduler } from '../../src/core/multi3/tasks';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-task-test-'));
const db = openMulti3Db(path.join(root, 'multi3.db'));
const audit = new AuditLog(db, path.join(root, 'anchor.json'));
const plans = new PlanService(db, audit);
const scheduler = new TaskScheduler(db, audit);
const reviews = new ReviewService(db, audit);
const keys = crypto.generateKeyPairSync('ed25519');
const pub = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
plans.createBoss('b', pub); plans.createSession('s', 'b', Date.now() + 60000);
plans.createProject('p', 'P', root); plans.createRequirement('p', 'r', 'goal');
plans.freezeRequirement('r', 'rv', { goal: 'g' });
plans.addAgent({ id: 'dev', name: 'Dev', role: 'developer', examStatus: 'PENDING', permissions: ['file.write', 'task.execute'] }, 'p');
plans.addAgent({ id: 'rev', name: 'Rev', role: 'reviewer', examStatus: 'PENDING', permissions: ['review.execute'] }, 'p');
new AgentProfileService(db, audit).save({ agentId: 'dev', credentialId: new ExamService(db, audit).record('dev', 'developer', ExamService.PASS_ANSWERS).credentialId! });
new AgentProfileService(db, audit).save({ agentId: 'rev', credentialId: new ExamService(db, audit).record('rev', 'reviewer', ExamService.PASS_ANSWERS).credentialId! });
const snap = { projectId: 'p', requirementVersionId: 'rv', goal: 'g',
  tasks: [
    { taskKey: 'T1', title: 'one', ownerAgentId: 'dev', dependsOn: [], acceptance: ['a'], outputArtifacts: ['a.txt'] },
    { taskKey: 'T2', title: 'two', ownerAgentId: 'dev', dependsOn: ['T1'], acceptance: ['b'], outputArtifacts: ['b.txt'] },
  ], expectedArtifacts: [{ path: 'dist/app.exe' }] };
const proposed = plans.propose('plan', snap);
const payload = { approvalId: 'ap', bossId: 'b', sessionId: 's', targetType: 'PLAN', targetId: proposed.planVersionId, targetHash: proposed.contentHash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: 'n', issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
plans.createApproval({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
plans.approve(proposed.planVersionId, 'ap'); plans.activate(proposed.planVersionId);

assert.equal(scheduler.refreshReady(proposed.planVersionId), 1);
const t1 = `${proposed.planVersionId}:T1`;
const t2 = `${proposed.planVersionId}:T2`;
assert.throws(() => scheduler.claim(t2, 'scheduler', 'idem-t2'), /TASK_NOT_READY/);
const claim1 = scheduler.claim(t1, 'scheduler', 'idem-t1');
scheduler.complete(t1, claim1.runId, claim1.fencingToken, { files: ['a.txt'] });
assert.throws(() => scheduler.fail(t1, claim1.runId, claim1.fencingToken, 'LATE_FAILURE'), /RUN_NOT_RUNNING|FENCING_TOKEN_STALE/);
assert.equal((db.prepare('SELECT status FROM task_runs WHERE id=?').get(claim1.runId) as any).status, 'COMPLETED');
assert.equal((db.prepare('SELECT status FROM plan_tasks WHERE id=?').get(t1) as any).status, 'COMPLETED');
assert.deepEqual(db.prepare("SELECT status,version FROM state_registry WHERE object_type='Task' AND object_id=?").get(t1),
  { status: 'COMPLETED', version: 3 });
assert.equal(scheduler.refreshReady(proposed.planVersionId), 1);
assert.throws(() => scheduler.claim(t2, 'scheduler', 'idem-t1'), /IDEMPOTENCY_KEY_ALREADY_USED/);
const claim2 = scheduler.claim(t2, 'scheduler', 'idem-t2');
// expired lease recovery: T2 is running; move expiry into the past
db.prepare('UPDATE task_leases SET lease_expires_at=? WHERE task_id=?').run(Date.now() - 1, t2);
assert.throws(() => scheduler.complete(t2, claim2.runId, claim2.fencingToken, {}), /FENCING_TOKEN_STALE/);
assert.throws(() => scheduler.fail(t2, claim2.runId, claim2.fencingToken, 'EXPIRED'), /FENCING_TOKEN_STALE/);
assert.equal(scheduler.recoverExpired(), 1);
assert.deepEqual(db.prepare("SELECT status,version FROM state_registry WHERE object_type='Task' AND object_id=?").get(t2),
  { status: 'READY', version: 3 });
assert.throws(() => scheduler.complete(t2, claim2.runId, claim2.fencingToken, {}), /FENCING_TOKEN_STALE|RUN_NOT_RUNNING/);
assert.equal(scheduler.refreshReady(proposed.planVersionId), 0);
const claim3 = scheduler.claim(t2, 'scheduler', 'idem-t2b');
scheduler.complete(t2, claim3.runId, claim3.fencingToken, {});
assert.throws(() => reviews.assign(proposed.planVersionId, t2, 'dev'), /REVIEWER_IS_DEVELOPER/);
db.prepare("DELETE FROM project_agents WHERE project_id='p' AND agent_id='rev'").run();
assert.throws(() => reviews.assign(proposed.planVersionId, t2, 'rev'), /REVIEWER_NOT_PROJECT_MEMBER/);
db.prepare("INSERT INTO project_agents (project_id,agent_id) VALUES ('p','rev')").run();
reviews.assign(proposed.planVersionId, t2, 'rev');
db.prepare("DELETE FROM project_agents WHERE project_id='p' AND agent_id='rev'").run();
assert.throws(() => reviews.submit(claim3.runId, 'rev', 'APPROVED', {}), /REVIEWER_NOT_PROJECT_MEMBER/);
db.prepare("INSERT INTO project_agents (project_id,agent_id) VALUES ('p','rev')").run();
reviews.submit(claim3.runId, 'rev', 'APPROVED', { checked: true });
assert.throws(() => reviews.submit(claim3.runId, 'dev', 'APPROVED', {}), /SELF_REVIEW_FORBIDDEN/);
assert.equal((db.prepare('SELECT COUNT(*) AS n FROM reviews').get() as any).n, 1);
console.log(JSON.stringify({ ok: true, claim1, claim2, claim3, reviews: 1, audit: audit.verify().ok }, null, 2));
