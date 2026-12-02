import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { canonicalJson, openMulti3Db } from '../../src/core/multi3/db';
import { PlanService } from '../../src/core/multi3/plans';
import { DeliveryService } from '../../src/core/multi3/delivery';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-delivery-'));
const db = openMulti3Db(path.join(root, 'db.sqlite'));
const audit = new AuditLog(db, path.join(root, 'anchor.json'));
const plans = new PlanService(db, audit);
const delivery = new DeliveryService(db, audit);
const keys = crypto.generateKeyPairSync('ed25519');
plans.createBoss('b', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
plans.createSession('s', 'b', Date.now() + 60000);
plans.createProject('p', 'P', root);
plans.createRequirement('p', 'r', 'build exe');
plans.freezeRequirement('r', 'rv', { goal: 'exe' });
plans.addAgent({ id: 'dev', name: 'Dev', role: 'developer', examStatus: 'PASSED', permissions: ['file.write'] }, 'p');
const snap = { projectId: 'p', requirementVersionId: 'rv', goal: 'exe',
  tasks: [{ taskKey: 'T1', title: 'build', ownerAgentId: 'dev', dependsOn: [], acceptance: ['exe'], outputArtifacts: ['dist/app.exe'] }],
  expectedArtifacts: [{ path: 'dist/app.exe', minSize: 3 }] };
const proposed = plans.propose('plan', snap);
const payload = { approvalId: 'ap', bossId: 'b', sessionId: 's', targetType: 'PLAN', targetId: proposed.planVersionId, targetHash: proposed.contentHash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: 'n', issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
plans.createApproval({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
plans.approve(proposed.planVersionId, 'ap'); plans.activate(proposed.planVersionId);

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'app.exe'), Buffer.from('MZ\0'));
const passed = delivery.verify(proposed.planVersionId, 'p', root);
assert.equal(passed.status, 'PASSED');
const actual = db.prepare('SELECT * FROM actual_artifacts WHERE delivery_id=?').get(passed.deliveryId) as any;
assert.equal(actual.size, 3);
assert.match(actual.sha256, /^[a-f0-9]{64}$/);

fs.unlinkSync(path.join(root, 'dist', 'app.exe'));
const blocked = delivery.verify(proposed.planVersionId, 'p', root);
assert.equal(blocked.status, 'BLOCKED');
assert.ok(blocked.issues.includes('MISSING:dist/app.exe'));

// A plan with no expected artifacts must not pass, even if a delivery row is inserted.
db.prepare("INSERT INTO plans (id,project_id,requirement_version_id,created_at) VALUES ('plan-empty','p','rv',?)").run(Date.now());
db.prepare("INSERT INTO plan_versions (id,plan_id,version,content_hash,snapshot_json,status,created_at) VALUES ('empty:v1','plan-empty',1,'h','{}','ACTIVE',?)").run(Date.now());
const empty = delivery.verify('empty:v1', 'p', root);
assert.equal(empty.status, 'BLOCKED');
assert.ok(empty.issues.includes('EMPTY_EXPECTED_ARTIFACTS'));
console.log(JSON.stringify({ ok: true, passed: passed.status, blocked: blocked.status, empty: empty.status, actualSha256: actual.sha256, issues: blocked.issues }, null, 2));
