import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentRuntime, RuntimeExecutor, RuntimeRequest, RuntimeResult } from '../../src/core/multi3/runtime';
import { BudgetService } from '../../src/core/multi3/budget';
import { openMulti3Db } from '../../src/core/multi3/db';
import { RuntimeSettingsService } from '../../src/core/multi3/settings3';

class CostRuntime implements AgentRuntime {
  readonly id = 'cost';
  readonly provider = 'scripted';
  readonly model = 'cost';
  calls = 0;
  constructor(private readonly costUsd = 40) {}
  async run(): Promise<RuntimeResult> { this.calls++; return { text: 'done', costUsd: this.costUsd }; }
}
class NoCostRuntime implements AgentRuntime {
  readonly id = 'nocost'; readonly provider = 'scripted'; readonly model = 'nocost';
  async run(): Promise<RuntimeResult> { return { text: 'no cost' }; }
}
class FailRuntime implements AgentRuntime {
  readonly id = 'fail'; readonly provider = 'scripted'; readonly model = 'fail';
  async run(): Promise<RuntimeResult> { throw new Error('PROVIDER_FAILED'); }
}
class HangRuntime implements AgentRuntime {
  readonly id = 'hang'; readonly provider = 'scripted'; readonly model = 'hang';
  async run(_request: RuntimeRequest, signal: AbortSignal): Promise<RuntimeResult> {
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('RUNTIME_TIMEOUT')), { once: true }));
    return { text: 'never' };
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-runtime-budget-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PASSED','[]')").run();
  db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('t','pv','T','T','dev','[]','[]','READY')").run();
  for (const id of ['r1', 'r2', 'r3', 'r4', 'r5']) db.prepare("INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES (?,?,?,'RUNNING','dev',1,?,?)").run(id, 't', 1, id, Date.now());
  new RuntimeSettingsService(db).save({ globalBudgetUsd: 100 });
  const executor = new RuntimeExecutor(db);
  const ok = new CostRuntime(40);
  await executor.execute('r1', ok, { taskId: 't', prompt: 'ok', estimatedUsd: 60 });
  assert.equal(ok.calls, 1);
  assert.equal(new BudgetService(db).remaining('p'), 60);

  const blocked = new CostRuntime(40);
  await assert.rejects(() => executor.execute('r2', blocked, { taskId: 't', prompt: 'too much', estimatedUsd: 70 }), /GLOBAL_BUDGET_EXCEEDED/);
  assert.equal(blocked.calls, 0);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM runtime_runs WHERE task_run_id='r2'").get() as any).n, 0);

  await assert.rejects(() => executor.execute('r3', new FailRuntime(), { taskId: 't', prompt: 'fail', estimatedUsd: 10 }), /PROVIDER_FAILED/);
  assert.equal(new BudgetService(db).remaining('p'), 50);

  await assert.rejects(() => executor.execute('r4', new HangRuntime(), { taskId: 't', prompt: 'hang', estimatedUsd: 10, timeoutMs: 1000 }), /RUNTIME_TIMEOUT/);
  assert.equal(new BudgetService(db).remaining('p'), 40);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM budget_reservations WHERE status='RESERVED'").get() as any).n, 0);
  await executor.execute('r5', new NoCostRuntime(), { taskId: 't', prompt: 'no cost', estimatedUsd: 10 });
  assert.equal(new BudgetService(db).remaining('p'), 30);
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM budget_reservations WHERE status='UNKNOWN_COST'").get() as any).n, 3);
  console.log(JSON.stringify({ ok: true, settledCost: 40, remaining: 60, overBudgetBlocked: true, runtimeNotCalled: true, failureUnknown: true, timeoutUnknown: true, unknownCount: 3, successWithoutCostUnknown: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
