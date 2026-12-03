import { ExamService } from '../../src/core/multi3/governance';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { spawnWorkerProcess } from '../../src/core/multi3/worker-manager';
import { AuditLog } from '../../src/core/multi3/audit';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-osworker-'));
const dbPath = path.join(root, 'db.sqlite');
const anchor = path.join(root, 'anchor.json');
const db = openMulti3Db(dbPath);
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

async function main() {
  const [a, b] = await Promise.all([
    spawnWorkerProcess({ dbPath, anchorPath: anchor, taskId: 't', owner: 'A', idempotencyKey: 'i1' }),
    spawnWorkerProcess({ dbPath, anchorPath: anchor, taskId: 't', owner: 'B', idempotencyKey: 'i2' }),
  ]);
  const codes = [a.code, b.code].sort();
  assert.deepEqual(codes, [0, 1]);
  const check = openMulti3Db(dbPath);
  const task = check.prepare("SELECT status FROM plan_tasks WHERE id='t'").get() as any;
  assert.equal(task.status, 'COMPLETED');
  assert.equal((check.prepare("SELECT COUNT(*) AS n FROM task_runs WHERE task_id='t'").get() as any).n, 1);
  assert.equal((check.prepare("SELECT COUNT(*) AS n FROM task_leases WHERE task_id='t'").get() as any).n, 1);
  assert.equal(new AuditLog(check, anchor).verify().ok, true);
  check.close();
  console.log(JSON.stringify({ ok: true, codes, stdoutA: a.stdout.trim(), stderrB: b.stderr.trim(), runs: 1, task: task.status }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
