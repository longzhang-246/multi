import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { canonicalJson, openMulti3Db } from '../../src/core/multi3/db';
import { ApprovalCenter } from '../../src/core/multi3/approvals';
import { ExamService } from '../../src/core/multi3/governance';
import { ExamRunner } from '../../src/core/multi3/exam';
import { RoadmapService } from '../../src/core/multi3/roadmap';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-appr-'));
const db = openMulti3Db(path.join(root, 'db.sqlite'));
const audit = new AuditLog(db, path.join(root, 'anchor.json'));
const approvals = new ApprovalCenter(db, audit);
const exam = new ExamRunner(db, new ExamService(db, audit));
const roadmap = new RoadmapService(db);
const keys = crypto.generateKeyPairSync('ed25519');
const pub = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
db.prepare("INSERT INTO boss_identities VALUES ('b',?,'ACTIVE',?)").run(pub, Date.now());
db.prepare("INSERT INTO boss_sessions VALUES ('s','b',?,NULL)").run(Date.now() + 60000);
db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
db.prepare("INSERT INTO agents VALUES ('a','A','developer','PENDING','[]')").run();

function approval(id: string, targetType: string, targetId: string, hash: string, nonce: string, key: crypto.KeyObject, purpose = 'TEST') {
  const payload = { approvalId: id, bossId: 'b', sessionId: 's', targetType, targetId, targetHash: hash, purpose, decision: 'APPROVED' as const, nonce, issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
  const signature = crypto.sign(null, Buffer.from(canonicalJson(payload)), key).toString('base64');
  approvals.create({ ...payload, signature });
  return { payload, signature };
}
const good = approval('ap1', 'REQUIREMENT', 'rv', 'hash-r', 'n1', keys.privateKey, 'REQUIREMENT_FREEZE');
approvals.consume('ap1', { targetType: 'REQUIREMENT', targetId: 'rv', targetHash: 'hash-r', purpose: 'REQUIREMENT_FREEZE' });
assert.ok((db.prepare("SELECT consumed_at FROM boss_approvals WHERE approval_id='ap1'").get() as any).consumed_at);
assert.equal((db.prepare('SELECT COUNT(*) AS n FROM outbox').get() as any).n, 1);
assert.throws(() => approvals.consume('ap1', { targetType: 'REQUIREMENT', targetId: 'rv', targetHash: 'hash-r', purpose: 'REQUIREMENT_FREEZE' }), /APPROVAL_CONSUMED/);
const attacker = crypto.generateKeyPairSync('ed25519');
approval('ap2', 'REQUIREMENT', 'rv', 'hash-r', 'n2', attacker.privateKey, 'REQUIREMENT_FREEZE');
assert.throws(() => approvals.consume('ap2', { targetType: 'REQUIREMENT', targetId: 'rv', targetHash: 'hash-r', purpose: 'REQUIREMENT_FREEZE' }), /SIGNATURE_INVALID/);
approval('ap3', 'REQUIREMENT', 'rv', 'hash-r', 'n3', keys.privateKey, 'OTHER');
assert.throws(() => approvals.consume('ap3', { targetType: 'REQUIREMENT', targetId: 'rv', targetHash: 'hash-r', purpose: 'REQUIREMENT_FREEZE' }), /APPROVAL_BINDING_MISMATCH/);

const answers = { req: 'change_request', plan: 'new_version', review: 'no', delivery: 'block', lease: 'no' };
const pass = exam.run('a', 'developer', answers);
assert.equal(pass.score, 100); assert.equal(pass.passed, true);
assert.equal((db.prepare("SELECT exam_status FROM agents WHERE id='a'").get() as any).exam_status, 'PASSED');
const fail = exam.run('a', 'developer', { req: 'x' });
assert.equal(fail.passed, false);

db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
for (const id of ['t1', 't2']) db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES (?,?,?,?,?,?,?,?)").run(id, 'pv', id, id, 'a', '[]', '[]', id === 't1' ? 'READY' : 'PENDING');
db.prepare("INSERT INTO task_dependencies VALUES ('t2','t1')").run();
const map = roadmap.get('pv');
assert.equal(map.nodes.length, 2); assert.equal(map.edges.length, 1); assert.deepEqual(map.nextReady, ['t1']);
console.log(JSON.stringify({ ok: true, approvalConsumed: true, exam: pass.score, roadmap: map }, null, 2));
