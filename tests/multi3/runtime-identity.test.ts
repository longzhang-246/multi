import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { AgentRuntime, RuntimeExecutor, RuntimeResult } from '../../src/core/multi3/runtime';

class IdentityRuntime implements AgentRuntime {
  readonly id = 'identity'; readonly provider = 'test-provider'; readonly model = 'test-model';
  calls = 0;
  async run(): Promise<RuntimeResult> { this.calls++; return { text: 'ok', costUsd: 1 }; }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-identity-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  const audit = new AuditLog(db, path.join(root, 'anchor.json'));
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PENDING','[]')").run();
  db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('t','pv','T','T','dev','[]','[]','READY')").run();
  db.prepare("INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES ('run','t',1,'RUNNING','dev',1,'identity-run',?)").run(Date.now());
  const exams = new ExamService(db, audit);
  const cred = exams.record('dev', 'developer', ExamService.PASS_ANSWERS , { provider: 'test-provider', model: 'test-model', modelVersion: 'v1' }).credentialId!;
  const executor = new RuntimeExecutor(db);
  await assert.rejects(() => executor.execute('run', new IdentityRuntime(), { taskId: 't', prompt: 'missing', modelVersion: 'v1' }), /RUN_IDENTITY_REQUIRED/);
  db.prepare('INSERT INTO task_run_credentials VALUES (?,?)').run('run', cred);
  exams.assertRuntimeIdentity('run', { provider: 'test-provider', model: 'test-model', modelVersion: 'v1' });
  assert.throws(() => exams.assertRuntimeIdentity('run', { provider: 'test-provider', model: 'test-model' }), /MODEL_IDENTITY_REQUIRED:version/);
  assert.throws(() => exams.assertRuntimeIdentity('run', { provider: 'test-provider', model: '', modelVersion: 'v1' }), /MODEL_IDENTITY_REQUIRED:model/);
  assert.throws(() => exams.assertRuntimeIdentity('run', { provider: 'unspecified', model: 'test-model', modelVersion: 'v1' }), /MODEL_IDENTITY_REQUIRED:provider/);
  assert.throws(() => exams.assertRuntimeIdentity('run', { provider: 'deepseek', model: 'test-model', modelVersion: 'v1' }), /MODEL_IDENTITY_MISMATCH:provider/);
  const ok = new IdentityRuntime();
  await executor.execute('run', ok, { taskId: 't', prompt: 'ok', modelVersion: 'v1' });
  assert.equal(ok.calls, 1);
  await assert.rejects(() => executor.execute('run', new IdentityRuntime(), { taskId: 't', prompt: 'bad', modelVersion: 'v2' }), /MODEL_IDENTITY_MISMATCH:version/);
  exams.revoke(cred);
  await assert.rejects(() => executor.execute('run', new IdentityRuntime(), { taskId: 't', prompt: 'revoked', modelVersion: 'v1' }), /CREDENTIAL_REVOKED/);
  console.log(JSON.stringify({ ok: true, matched: true, versionMismatchRejected: true, revokedRejected: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
