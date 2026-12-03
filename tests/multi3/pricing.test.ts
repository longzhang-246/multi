import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BudgetService } from '../../src/core/multi3/budget';
import { AuditLog } from '../../src/core/multi3/audit';
import { openMulti3Db } from '../../src/core/multi3/db';
import { ExamService } from '../../src/core/multi3/governance';
import { ModelPricingService } from '../../src/core/multi3/pricing';
import { AgentRuntime, RuntimeExecutor, RuntimeResult } from '../../src/core/multi3/runtime';
import { RuntimeSettingsService } from '../../src/core/multi3/settings3';

class UsageRuntime implements AgentRuntime {
  readonly id = 'usage'; readonly provider = 'test-provider'; readonly model = 'test-model';
  async run(): Promise<RuntimeResult> { return { text: 'ok', usage: { inputTokens: 1000, outputTokens: 500, cachedTokens: 200 } }; }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-pricing-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PASSED','[]')").run();
  db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('t','pv','T','T','dev','[]','[]','READY')").run();
  db.prepare("INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES ('run','t',1,'RUNNING','dev',1,'pricing-run',?)").run(Date.now());
  const exams=new ExamService(db,new AuditLog(db,path.join(root,'anchor.json')));
  const cred=exams.record('dev','developer',ExamService.PASS_ANSWERS,{provider:'test-provider',model:'test-model',modelVersion:'v1'}).credentialId!;
  db.prepare('INSERT INTO task_run_credentials VALUES (?,?)').run('run',cred);
  new RuntimeSettingsService(db).save({ globalBudgetUsd: 100 });
  new ModelPricingService(db).set({ provider: 'test-provider', model: 'test-model', modelVersion: 'v1', inputPer1kUsd: 0.01, outputPer1kUsd: 0.02, cachedPer1kUsd: 0.005 });
  assert.equal(new ModelPricingService(db).cost('test-provider', 'test-model', { inputTokens: 1000, outputTokens: 500, cachedTokens: 200 }, 'v1'), 0.019);
  await new RuntimeExecutor(db).execute('run', new UsageRuntime(), { taskId: 't', prompt: 'usage', estimatedUsd: 1, modelVersion: 'v1' });
  const usage = new BudgetService(db).usage('p');
  assert.equal(usage.settledUsd, 0.019);
  assert.equal(usage.reservedUsd, 0);
  assert.equal(new BudgetService(db).remaining('p'), 99.981);
  console.log(JSON.stringify({ ok: true, cost: 0.019, settled: usage.settledUsd, remaining: 99.981, tokenSplit: { input: 800, cached: 200, output: 500 } }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
