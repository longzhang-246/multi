import assert from 'node:assert/strict';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { canonicalJson, openMulti3Db, sha256 } from '../../src/core/multi3/db';
import { ExamService, ProgressService, SelfCheckService } from '../../src/core/multi3/governance';
import { TaskScheduler } from '../../src/core/multi3/tasks';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-gov-'));
const db = openMulti3Db(path.join(root, 'db.sqlite'));
const audit = new AuditLog(db, path.join(root, 'anchor.json'));
const scheduler = new TaskScheduler(db, audit);
const exams = new ExamService(db, audit);
const progress = new ProgressService(db);
const selfcheck = new SelfCheckService(db, audit, scheduler);
db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PENDING','[\"file.write\"]')").run();
db.prepare("INSERT INTO project_agents VALUES ('p','dev')").run();
assert.equal(exams.record('dev', 'developer', ExamService.FAIL_ANSWERS).passed, false);
new AgentProfileService(db, audit).save({ agentId: 'dev', credentialId: new ExamService(db, audit).record('dev', 'developer', ExamService.PASS_ANSWERS).credentialId! });
db.prepare("UPDATE agents SET permissions_json='[\"task.execute\"]' WHERE id='dev'").run();
const snapshot = { projectId: 'p', requirementVersionId: 'rv', goal: 'g', tasks: [
  { taskKey: 'T1', title: 'one', ownerAgentId: 'dev', dependsOn: [], acceptance: ['a'], outputArtifacts: ['a'] },
  { taskKey: 'T2', title: 'two', ownerAgentId: 'dev', dependsOn: ['T1'], acceptance: ['b'], outputArtifacts: ['b'] },
], expectedArtifacts: [{ path: 'out.txt' }] };
const hash = sha256(canonicalJson(snapshot));
db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,?,?,'PROPOSED',?)").run(hash, canonicalJson(snapshot), Date.now());
for (const [key, title] of [['T1', 'one'], ['T2', 'two']]) {
  db.prepare('INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES (?,?,?,?,?,?,?,?)').run(`pv:${key}`, 'pv', key, title, 'dev', '[]', '[]', 'PENDING');
}
db.prepare("INSERT INTO task_dependencies VALUES ('pv:T2','pv:T1')").run();
db.prepare("INSERT INTO boss_identities VALUES ('b','pem','ACTIVE',?)").run(Date.now());
db.prepare("INSERT INTO boss_sessions VALUES ('s','b',?,NULL)").run(Date.now()+60000);
db.prepare("INSERT INTO boss_approvals VALUES ('ap','b','s','PLAN','pv',?,'PLAN_APPROVAL','APPROVED','n1',?,?, 'sig',NULL)").run(hash, Date.now(), Date.now()+60000);
db.prepare("INSERT INTO plan_approvals VALUES ('pa','pv','ap',?,?)").run(hash, Date.now());
db.prepare("UPDATE plan_versions SET status='ACTIVE' WHERE id='pv'").run();

assert.equal(scheduler.refreshReady('pv'), 1);
let p = progress.compute('pv');
assert.equal(p.total, 2); assert.equal(p.percent, 0); assert.deepEqual(p.nextReady, ['T1']);
const claim = scheduler.claim('pv:T1', 'test', 'idem-1');
scheduler.complete('pv:T1', claim.runId, claim.fencingToken, { ok: true });
assert.equal(scheduler.refreshReady('pv'), 1);
p = progress.compute('pv');
assert.equal(p.completed, 1); assert.equal(p.percent, 50);
const claim2 = scheduler.claim('pv:T2', 'test', 'idem-2');
db.prepare('UPDATE task_leases SET lease_expires_at=? WHERE task_id=?').run(Date.now() - 1, 'pv:T2');
const check = selfcheck.run();
assert.equal(check.recoveredLeases, 1);
assert.ok(check.issues.some(i => i.startsWith('UNPUBLISHED_OUTBOX')));
db.prepare('UPDATE outbox SET published_at=? WHERE published_at IS NULL').run(Date.now());
const clean = selfcheck.run();
assert.equal(clean.ok, true);
console.log(JSON.stringify({ ok: true, examPassed: true, progress: p, selfcheck: check, clean, audit: audit.verify().ok }, null, 2));
