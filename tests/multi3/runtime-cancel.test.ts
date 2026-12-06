import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BudgetService } from '../../src/core/multi3/budget';
import { openMulti3Db } from '../../src/core/multi3/db';
import { AgentRuntime, RuntimeExecutor, RuntimeRequest, RuntimeResult } from '../../src/core/multi3/runtime';
import { RuntimeSettingsService } from '../../src/core/multi3/settings3';

class SlowRuntime implements AgentRuntime {
  readonly id = 'slow'; readonly provider = 'scripted'; readonly model = 'slow';
  async run(_request: RuntimeRequest, signal: AbortSignal): Promise<RuntimeResult> {
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('RUNTIME_CANCELLED')), { once: true }));
    return { text: 'never' };
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-cancel-'));
  const db = openMulti3Db(path.join(root, 'db.sqlite'));
  db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PASSED','[]')").run();
  db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('t','pv','T','T','dev','[]','[]','READY')").run();
  db.prepare("INSERT INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at) VALUES ('run','t',1,'RUNNING','dev',1,'cancel-run',?)").run(Date.now());
  new RuntimeSettingsService(db).save({ globalBudgetUsd: 100 });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 100);
  await assert.rejects(() => new RuntimeExecutor(db).execute('run', new SlowRuntime(), { taskId: 't', prompt: 'slow', estimatedUsd: 10, signal: controller.signal, timeoutMs: 5000 }), /RUNTIME_CANCELLED/);
  assert.equal((db.prepare("SELECT status FROM runtime_runs WHERE task_run_id='run'").get() as any).status, 'CANCELLED');
  const reservation = db.prepare("SELECT status FROM budget_reservations WHERE idempotency_key='task-run:run'").get() as any;
  assert.equal(reservation.status, 'UNKNOWN_COST');
  assert.equal(new BudgetService(db).remaining('p'), 90);
  console.log(JSON.stringify({ ok: true, run: 'CANCELLED', reservation: 'UNKNOWN_COST', remaining: 90, notSilentlyReleased: true }, null, 2));
  db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
