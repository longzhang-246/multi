import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import { AutoRecoveryService } from '../../src/core/multi3/auto-recovery';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { TaskScheduler } from '../../src/core/multi3/tasks';
import { spawnWorkerProcess } from '../../src/core/multi3/worker-manager';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-auto-worker-'));
  const dbPath = path.join(root, 'db.sqlite');
  const anchor = path.join(root, 'anchor.json');
  const db = openMulti3Db(dbPath);
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PENDING','[]')").run();
  db.prepare("INSERT INTO project_agents VALUES ('p','dev')").run();
  const profileAudit = new AuditLog(db, path.join(root, 'profile-anchor.json'));
  const credentialId = new ExamService(db, profileAudit).record('dev', 'developer', ExamService.PASS_ANSWERS , { provider: 'scripted', model: 'deterministic', modelVersion: 'v1' }).credentialId!;
  new AgentProfileService(db, profileAudit).save({ agentId: 'dev', credentialId });
  db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('t','pv','T','T','dev','[]','[]','RUNNING')").run();
  db.prepare("INSERT INTO task_leases VALUES ('t','dead-worker',1,?)").run(Date.now() - 500);
  db.prepare("INSERT INTO boss_identities VALUES ('b','pem','ACTIVE',?)").run(Date.now());
  db.prepare("INSERT INTO boss_sessions VALUES ('s','b',?,NULL)").run(Date.now() + 60000);
  db.prepare("INSERT INTO boss_approvals VALUES ('ap','b','s','PLAN','pv','h','PLAN_APPROVAL','APPROVED','n1',?,?, 'sig',NULL)").run(Date.now(), Date.now() + 60000);
  db.prepare("INSERT INTO plan_approvals VALUES ('pa','pv','ap','h',?)").run(Date.now());
  db.prepare("UPDATE plan_versions SET status='ACTIVE' WHERE id='pv'").run();
  db.close();

  const parent = openMulti3Db(dbPath);
  const audit = new AuditLog(parent, anchor);
  const auto = new AutoRecoveryService(parent, audit, new TaskScheduler(parent, audit), (taskId, idempotencyKey) =>
    spawnWorkerProcess({ dbPath, anchorPath: anchor, taskId, owner: 'auto-recovery', idempotencyKey }));
  const result = await auto.runOnceWithWorker();
  assert.equal(result.recovered, 1);
  assert.equal(result.launched, 1, JSON.stringify(result.errors));
  const check = openMulti3Db(dbPath);
  assert.equal((check.prepare("SELECT status FROM plan_tasks WHERE id='t'").get() as any).status, 'COMPLETED');
  assert.equal((check.prepare("SELECT COUNT(*) AS n FROM task_runs WHERE task_id='t'").get() as any).n, 1);
  check.close(); parent.close();
  console.log(JSON.stringify({ ok: true, recovered: result.recovered, launched: result.launched, task: 'COMPLETED', realProcess: true }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
