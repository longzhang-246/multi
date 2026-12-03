import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import { AuditLog } from '../../src/core/multi3/audit';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { ReviewService } from '../../src/core/multi3/tasks';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-review-run-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const audit = new AuditLog(db, path.join(root, 'audit.anchor.jsonl'));
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  db.prepare("INSERT INTO project_meta (project_id,description,status,updated_at) VALUES ('p','','ACTIVE',?)").run(Date.now());
  db.prepare("INSERT INTO requirements VALUES ('r','p','goal',?)").run(Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare("INSERT INTO plans VALUES ('plan','p','rv',?)").run(Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  for (const [id, role] of [['dev', 'developer'], ['rev', 'reviewer']]) {
    db.prepare("INSERT INTO agents VALUES (?,?,?,'PENDING','[]')").run(id, id, role);
    db.prepare('INSERT INTO project_agents VALUES (?,?)').run('p', id);
    const credential = new ExamService(db, audit).record(id, role, ExamService.PASS_ANSWERS).credentialId!;
    new AgentProfileService(db, audit).save({ agentId: id, credentialId: credential });
  }
  db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('t','pv','T','T','dev','[]','[]','COMPLETED')").run();
  const reviews = new ReviewService(db, audit);

  db.prepare("INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES ('old-run','t',1,'RUNNING','dev',1,'old',?)").run(Date.now());
  assert.throws(() => reviews.assign('pv', 't', 'rev'), /REVIEW_RUN_NOT_COMPLETED/);
  db.prepare("UPDATE task_runs SET status='FAILED' WHERE id='old-run'").run();
  assert.throws(() => reviews.assign('pv', 't', 'rev'), /REVIEW_RUN_NOT_COMPLETED/);
  db.prepare("UPDATE task_runs SET status='COMPLETED' WHERE id='old-run'").run();
  db.prepare("INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES ('new-run','t',2,'COMPLETED','dev',2,'new',?)").run(Date.now() + 1);
  assert.throws(() => reviews.assign('pv', 't', 'dev'), /REVIEWER_IS_DEVELOPER/);
  reviews.assign('pv', 't', 'rev');
  const assignment = db.prepare("SELECT id,task_run_id FROM reviewer_assignments WHERE task_id='t'").get() as any;
  assert.equal(assignment.task_run_id, 'new-run');
  reviews.start(assignment.id, 'rev');
  assert.throws(() => reviews.submit('old-run', 'rev', 'APPROVED', []), /REVIEW_RUN_MISMATCH/);
  reviews.submit('new-run', 'rev', 'APPROVED', []);
  const review = db.prepare("SELECT decision,task_run_id FROM reviews WHERE task_run_id='new-run'").get() as any;
  assert.equal(review.decision, 'APPROVED');
  console.log(JSON.stringify({ ok: true, runningRejected: true, failedRejected: true, oldRunRejected: true, selfReviewRejected: true, completedRunAccepted: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
