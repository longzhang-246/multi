import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { ExamService } from '../../src/core/multi3/governance';
import { canonicalJson, openMulti3Db } from '../../src/core/multi3/db';
import { PlanService } from '../../src/core/multi3/plans';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-core-test-'));
const dbPath = path.join(root, 'multi3.db');
const anchorPath = path.join(root, 'audit.anchor.json');
const db = openMulti3Db(dbPath);
const audit = new AuditLog(db, anchorPath);
const plans = new PlanService(db, audit);

assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
const p = crypto.generateKeyPairSync('ed25519');
const pub = p.publicKey.export({ type: 'spki', format: 'pem' }).toString();
plans.createBoss('boss-1', pub);
plans.createSession('sess-1', 'boss-1', Date.now() + 60000);
plans.createProject('proj-1', 'Test', root);
plans.createRequirement('proj-1', 'req-1', 'Build a calculator');
const frozen = plans.freezeRequirement('req-1', 'reqv-1', { behavior: 'add/subtract' });
plans.addAgent({ id: 'agent-1', name: 'Dev', role: 'developer', examStatus: 'PENDING', permissions: ['file.write'] }, 'proj-1');
plans.addAgent({ id: 'agent-2', name: 'Reviewer', role: 'reviewer', examStatus: 'PENDING', permissions: ['review.execute'] }, 'proj-1');
new ExamService(db, audit).record('agent-1','developer',ExamService.PASS_ANSWERS);
new ExamService(db, audit).record('agent-2','reviewer',ExamService.PASS_ANSWERS);

function snapshot(goal: string, withCycle = false) {
  return {
    projectId: 'proj-1',
    requirementVersionId: 'reqv-1',
    goal,
    tasks: withCycle ? [
      { taskKey: 'T1', title: 'one', ownerAgentId: 'agent-1', dependsOn: ['T2'], acceptance: ['a'], outputArtifacts: ['out/a.txt'] },
      { taskKey: 'T2', title: 'two', ownerAgentId: 'agent-1', dependsOn: ['T1'], acceptance: ['b'], outputArtifacts: ['out/b.txt'] },
    ] : [
      { taskKey: 'T1', title: 'one', ownerAgentId: 'agent-1', dependsOn: [], acceptance: ['a'], outputArtifacts: ['out/a.txt'] },
      { taskKey: 'T2', title: 'two', ownerAgentId: 'agent-1', dependsOn: ['T1'], acceptance: ['b'], outputArtifacts: ['out/b.txt'] },
    ],
    expectedArtifacts: [{ path: 'dist/app.exe', minSize: 1 }],
  };
}

const proposed = plans.propose('plan-1', snapshot('v1'));
assert.equal(proposed.version, 1);
assert.match(proposed.contentHash, /^[a-f0-9]{64}$/);

function approvalFor(targetId: string, targetHash: string, key: crypto.KeyObject, approvalId: string, nonce: string) {
  const payload = {
    approvalId, bossId: 'boss-1', sessionId: 'sess-1', targetType: 'PLAN', targetId, targetHash,
    purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce, issuedAt: Date.now(), expiresAt: Date.now() + 60000,
  };
  const signature = crypto.sign(null, Buffer.from(canonicalJson(payload)), key).toString('base64');
  plans.createApproval({ ...payload, signature });
  return { payload, signature };
}

// Real approval must bind to the proposed content hash and BOSS public key.
const good = approvalFor(proposed.planVersionId, proposed.contentHash, p.privateKey, 'approval-1', 'nonce-1');
plans.approve(proposed.planVersionId, 'approval-1');
plans.activate(proposed.planVersionId);
let pv = db.prepare('SELECT status FROM plan_versions WHERE id=?').get(proposed.planVersionId) as any;
assert.equal(pv.status, 'ACTIVE');

// Approved plan content cannot be changed or extended.
assert.throws(() => db.prepare("UPDATE plan_tasks SET title='hacked' WHERE task_key='T1'").run(), /PLAN_CONTENT_IMMUTABLE/);
assert.throws(() => db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json) VALUES ('x',?,'T3','x','agent-1','[]','[]')").run(proposed.planVersionId), /PLAN_CONTENT_IMMUTABLE/);

// Fake approval signed by another key, even with a valid-looking row, must fail.
const attacker = crypto.generateKeyPairSync('ed25519');
const fakePlan = plans.propose('plan-2', snapshot('v2'));
const fake = approvalFor(fakePlan.planVersionId, fakePlan.contentHash, attacker.privateKey, 'approval-2', 'nonce-2');
assert.throws(() => plans.approve(fakePlan.planVersionId, 'approval-2'), /SIGNATURE_INVALID/);

// Revoked session must fail.
plans.createBoss('boss-2', p.publicKey.export({ type: 'spki', format: 'pem' }).toString());
plans.createSession('sess-revoked', 'boss-2', Date.now() + 60000);
plans.revokeSession('sess-revoked');
const revokedPlan = plans.propose('plan-3', snapshot('v3'));
const revokedPayload = { approvalId: 'approval-3', bossId: 'boss-2', sessionId: 'sess-revoked', targetType: 'PLAN', targetId: revokedPlan.planVersionId, targetHash: revokedPlan.contentHash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: 'nonce-3', issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
const revokedSig = crypto.sign(null, Buffer.from(canonicalJson(revokedPayload)), p.privateKey).toString('base64');
plans.createApproval({ ...revokedPayload, signature: revokedSig });
assert.throws(() => plans.approve(revokedPlan.planVersionId, 'approval-3'), /SESSION_REVOKED/);

// Cyclic DAG is rejected before insertion.
assert.throws(() => plans.propose('plan-cycle', snapshot('cycle', true)), /DAG_CYCLE/);

// Audit hash chain and external anchor.
assert.equal(audit.verify().ok, true);
fs.writeFileSync(anchorPath, JSON.stringify({ lastHash: 'TAMPERED' }), 'utf8');
const broken = audit.verify();
assert.equal(broken.ok, false);
assert.ok(['ANCHOR_MISMATCH', 'ANCHOR_LEGACY_UNSIGNED'].includes(String(broken.reason)), String(broken.reason));

console.log(JSON.stringify({
  ok: true,
  planVersionId: proposed.planVersionId,
  planHash: proposed.contentHash,
  approval: good.payload.approvalId,
  auditEvents: audit.verify().checked,
  anchorTamperDetected: !broken.ok,
  dbPath,
}, null, 2));
