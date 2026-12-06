import assert from 'node:assert/strict';
import { ExamService } from '../../src/core/multi3/governance';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { openMulti3Db } from '../../src/core/multi3/db';
import { RuntimeExecutor, ScriptedRuntime } from '../../src/core/multi3/runtime';
import { TaskScheduler } from '../../src/core/multi3/tasks';
import { WorkerEngine } from '../../src/core/multi3/worker';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-worker-'));
const db = openMulti3Db(path.join(root, 'db.sqlite'));
const audit = new AuditLog(db, path.join(root, 'anchor.json'));
const scheduler = new TaskScheduler(db, audit);
const engine = new WorkerEngine(scheduler, new RuntimeExecutor(db));
db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
db.prepare(`INSERT INTO agents VALUES ('dev','Dev','developer','PASSED','["task.execute"]')`).run();
db.prepare("INSERT INTO project_agents VALUES ('p','dev')").run();
for (const id of ['t1', 't2']) db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES (?,?,?,?,?,?,?,?)").run(id, 'pv', id, id, 'dev', '[]', '[]', 'READY');
db.prepare("INSERT INTO boss_identities VALUES ('b','pem','ACTIVE',?)").run(Date.now());
db.prepare("INSERT INTO boss_sessions VALUES ('s','b',?,NULL)").run(Date.now()+60000);
db.prepare("INSERT INTO boss_approvals VALUES ('ap','b','s','PLAN','pv',?,'PLAN_APPROVAL','APPROVED','n1',?,?, 'sig',NULL)").run('h', Date.now(), Date.now()+60000);
db.prepare("INSERT INTO plan_approvals VALUES ('pa','pv','ap',?,?)").run('h', Date.now());
db.prepare("UPDATE plan_versions SET status='ACTIVE' WHERE id='pv'").run();

new AgentProfileService(db, audit).save({ agentId: 'dev', credentialId: new ExamService(db, audit).record('dev', 'developer', ExamService.PASS_ANSWERS).credentialId! });
async function main() {
  const ok = await engine.runOnce('t1', 'worker', 'idem-1', new ScriptedRuntime('ok'), { taskId: 't1', prompt: 'do' });
  assert.equal(ok.text, 'completed:t1');
  assert.equal((db.prepare("SELECT status FROM plan_tasks WHERE id='t1'").get() as any).status, 'COMPLETED');
  assert.equal((db.prepare("SELECT status FROM runtime_runs WHERE task_run_id=(SELECT id FROM task_runs WHERE task_id='t1')").get() as any).status, 'COMPLETED');
  await assert.rejects(() => engine.runOnce('t2', 'worker', 'idem-2', new ScriptedRuntime('fail'), { taskId: 't2', prompt: 'do' }), /SCRIPTED_FAILURE/);
  assert.equal((db.prepare("SELECT status FROM plan_tasks WHERE id='t2'").get() as any).status, 'FAILED');
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM task_leases WHERE task_id='t2'").get() as any).n, 0);
  const runs = db.prepare('SELECT status, COUNT(*) AS n FROM runtime_runs GROUP BY status ORDER BY status').all();
  console.log(JSON.stringify({ ok: true, runs, audit: audit.verify().ok }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
