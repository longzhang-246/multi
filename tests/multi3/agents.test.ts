import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { ExamService } from '../../src/core/multi3/governance';
import { openMulti3Db } from '../../src/core/multi3/db';
import { AgentRegistry, AssignmentService, ROLE_PERMISSIONS } from '../../src/core/multi3/agents';
import { OutboxPublisher, RuntimeExecutor, ScriptedRuntime } from '../../src/core/multi3/runtime';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-agents-'));
const db = openMulti3Db(path.join(root, 'db.sqlite'));
const audit = new AuditLog(db, path.join(root, 'anchor.json'));
const agents = new AgentRegistry(db, audit);
const exams = new ExamService(db, audit);
const assignments = new AssignmentService(db, agents, audit);
const runtime = new RuntimeExecutor(db);
const outbox = new OutboxPublisher(db);
db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
for (const id of ['dev1', 'dev2']) agents.register('p', { id, name: id, role: 'developer', examStatus: 'PENDING' });
agents.register('p', { id: 'pending', name: 'pending', role: 'developer', examStatus: 'PENDING' });
new AgentProfileService(db, audit).save({ agentId: 'dev1', credentialId: new ExamService(db, audit).record('dev1', 'developer', ExamService.PASS_ANSWERS).credentialId! });
new AgentProfileService(db, audit).save({ agentId: 'dev2', credentialId: new ExamService(db, audit).record('dev2', 'developer', ExamService.PASS_ANSWERS).credentialId! });
for (const [id, key] of [['t1', 'T1'], ['t2', 'T2']]) {
  db.prepare('INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES (?,?,?,?,?,?,?,?)').run(id, 'pv', key, key, 'dev1', '[]', '[]', 'PENDING');
}
assert.deepEqual(ROLE_PERMISSIONS.developer.includes('task.execute'), true);
assert.throws(() => agents.assertPermission('pending', 'task.execute'), /AGENT_NOT_EXAMINED/);
assert.throws(() => agents.assertPermission('dev1', 'review.execute'), /PERMISSION_DENIED/);
assert.equal(assignments.assign('pv', 'T1', ['dev1', 'dev2']), 'dev1');
db.prepare("UPDATE plan_tasks SET status='READY' WHERE id='t1'").run();
assert.equal(assignments.assign('pv', 'T2', ['dev1', 'dev2']), 'dev2');
assert.throws(() => assignments.assign('pv', 'T2', ['pending']), /NO_QUALIFIED_AGENT/);
const chosen = db.prepare("SELECT owner_agent_id FROM plan_tasks WHERE id='t2'").get() as any;
assert.equal(chosen.owner_agent_id, 'dev2');
// runtime & outbox
async function main() {
db.prepare("INSERT INTO task_runs VALUES ('run1','t1',1,'RUNNING','dev1',1,'idem',?,NULL)").run(Date.now());
const ok = await runtime.execute('run1', new ScriptedRuntime('ok'), { taskId: 'T1', prompt: 'do' });
assert.equal(ok.text, 'completed:T1');
await assert.rejects(() => runtime.execute('run1', new ScriptedRuntime('fail'), { taskId: 'T1', prompt: 'do' }), /SCRIPTED_FAILURE/);
await assert.rejects(() => runtime.execute('run1', new ScriptedRuntime('hang'), { taskId: 'T1', prompt: 'do', timeoutMs: 10 }), /RUNTIME_TIMEOUT/);
db.prepare("INSERT INTO outbox (id,aggregate_type,aggregate_id,event_type,payload_json,created_at) VALUES ('o1','TASK','t1','X','{}',?)").run(Date.now());
let seen = 0;
assert.equal(outbox.publish(() => { seen++; }), 1);
assert.equal(seen, 1);
assert.equal(outbox.publish(() => { seen++; }), 0);
console.log(JSON.stringify({ ok: true, chosen: chosen.owner_agent_id, outboxSeen: seen, runtimeRows: db.prepare('SELECT status FROM runtime_runs').all() }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
