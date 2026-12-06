import { ExamService } from '../../src/core/multi3/governance';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { openMulti3Db } from '../../src/core/multi3/db';
import { TaskScheduler } from '../../src/core/multi3/tasks';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-crash-'));
const dbPath = path.join(root, 'db.sqlite');
const anchor = path.join(root, 'anchor.json');
let db = openMulti3Db(dbPath);
db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
db.prepare(`INSERT INTO agents VALUES ('dev','Dev','developer','PASSED','["task.execute"]')`).run();
db.prepare("INSERT INTO project_agents VALUES ('p','dev')").run();
const profileAudit = new AuditLog(db, path.join(root, 'profile-anchor.json'));
new AgentProfileService(db, profileAudit).save({ agentId: 'dev', credentialId: new ExamService(db, profileAudit).record('dev', 'developer', ExamService.PASS_ANSWERS).credentialId! });
db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('t','pv','T','T','dev','[]','[]','READY')").run();
db.prepare("INSERT INTO boss_identities VALUES ('b','pem','ACTIVE',?)").run(Date.now());
db.prepare("INSERT INTO boss_sessions VALUES ('s','b',?,NULL)").run(Date.now()+60000);
db.prepare("INSERT INTO boss_approvals VALUES ('ap','b','s','PLAN','pv',?,'PLAN_APPROVAL','APPROVED','n1',?,?, 'sig',NULL)").run('h', Date.now(), Date.now()+60000);
db.prepare("INSERT INTO plan_approvals VALUES ('pa','pv','ap',?,?)").run('h', Date.now());
db.prepare("UPDATE plan_versions SET status='ACTIVE' WHERE id='pv'").run();

db.close();

const cli = path.resolve(__dirname, '../../src/core/multi3/worker-cli.js');
const child = spawn(process.execPath, [cli, dbPath, anchor, 't', 'worker', 'crash-idem', 'hang'], { stdio: 'ignore', windowsHide: true });
async function main() {
  let state = '';
  for (let i = 0; i < 100; i++) {
    await new Promise(r => setTimeout(r, 50));
    db = openMulti3Db(dbPath);
    state = db.prepare("SELECT status FROM runtime_runs WHERE status='RUNNING'").get()?.status || '';
    db.close();
    if (state === 'RUNNING') break;
  }
  assert.equal(state, 'RUNNING');
  child.kill();
  await new Promise<void>(resolve => child.on('close', () => resolve()));
  db = openMulti3Db(dbPath);
  const run = db.prepare("SELECT id,fencing_token,status FROM task_runs WHERE task_id='t'").get() as any;
  db.prepare('UPDATE task_leases SET lease_expires_at=? WHERE task_id=?').run(Date.now() - 1, 't');
  const scheduler = new TaskScheduler(db, new AuditLog(db, anchor));
  assert.equal(scheduler.recoverExpired(), 1);
  assert.equal((db.prepare("SELECT status FROM plan_tasks WHERE id='t'").get() as any).status, 'READY');
  assert.equal(db.prepare('SELECT status FROM task_runs WHERE id=?').get(run.id).status, 'FAILED');
  assert.deepEqual(db.prepare('SELECT status,error_code FROM runtime_runs WHERE task_run_id=?').get(run.id),
    { status: 'FAILED', error_code: 'LEASE_EXPIRED' });
  assert.throws(() => scheduler.complete('t', run.id, run.fencing_token, {}), /FENCING_TOKEN_STALE|RUN_NOT_RUNNING/);
  db.close();
  console.log(JSON.stringify({ ok: true, killedPid: child.pid, recovered: 'READY', staleRun: run.id, staleFencing: run.fencing_token }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
