import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import { AuditLog } from '../../src/core/multi3/audit';
import { ContinuationService } from '../../src/core/multi3/continuity';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { AgentRuntime, RuntimeExecutor, RuntimeRequest, RuntimeResult } from '../../src/core/multi3/runtime';
import { TaskScheduler } from '../../src/core/multi3/tasks';
import { WorkerEngine } from '../../src/core/multi3/worker';

class CaptureRuntime implements AgentRuntime {
  readonly id = 'capture'; readonly provider = 'scripted'; readonly model = 'deterministic';
  prompt = '';
  async run(request: RuntimeRequest): Promise<RuntimeResult> { this.prompt = request.prompt; return { text: 'continued' }; }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-cont-exec-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite')); const audit = new AuditLog(db, path.join(root, 'anchor.json'));
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', '原始需求不可变', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h',?,'FROZEN',?)").run(JSON.stringify({ goal: '原始需求不可变' }), Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PENDING','[]')").run();
  db.prepare("INSERT INTO project_agents VALUES ('p','dev')").run();
  const cred = new ExamService(db, audit).record('dev', 'developer', ExamService.PASS_ANSWERS , { provider: 'scripted', model: 'deterministic', modelVersion: 'v1' }).credentialId!;
  new AgentProfileService(db, audit).save({ agentId: 'dev', credentialId: cred });
  db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('t','pv','T','T','dev','[]','[]','READY')").run();
  db.prepare("INSERT INTO boss_identities VALUES ('b','pem','ACTIVE',?)").run(Date.now());
  db.prepare("INSERT INTO boss_sessions VALUES ('s','b',?,NULL)").run(Date.now() + 60000);
  db.prepare("INSERT INTO boss_approvals VALUES ('ap','b','s','PLAN','pv','h','PLAN_APPROVAL','APPROVED','n',?,?, 'sig',NULL)").run(Date.now(), Date.now() + 60000);
  db.prepare("INSERT INTO plan_approvals VALUES ('pa','pv','ap','h',?)").run(Date.now());
  db.prepare("UPDATE plan_versions SET status='ACTIVE' WHERE id='pv'").run();
  const continuity = new ContinuationService(db, audit);
  const record = continuity.suggest('t', 'dev', 80, 100, { checkpoint: 1 });
  const engine = new WorkerEngine(new TaskScheduler(db, audit), new RuntimeExecutor(db));
  const runtime = new CaptureRuntime();
  const result = await continuity.resume(record.recordId, 'w', 'resume-once', engine, runtime);
  assert.equal(result.text, 'continued');
  assert.ok(runtime.prompt.includes('Original requirement (immutable): 原始需求不可变'));
  assert.equal((db.prepare("SELECT status FROM plan_tasks WHERE id='t'").get() as any).status, 'COMPLETED');
  assert.equal((db.prepare('SELECT status FROM continuation_records WHERE id=?').get(record.recordId) as any).status, 'RESUMED');
  assert.equal((db.prepare("SELECT original_text FROM requirements WHERE id='r'").get() as any).original_text, '原始需求不可变');
  console.log(JSON.stringify({ ok: true, task: 'COMPLETED', continuation: 'RESUMED', originalRequirementUnchanged: true, promptHasImmutableRequirement: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
