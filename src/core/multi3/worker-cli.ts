import fs from 'node:fs';
import path from 'node:path';
import { AuditLog } from './audit';
import { openMulti3Db } from './db';
import { RuntimeExecutor, ScriptedRuntime } from './runtime';
import { TaskScheduler } from './tasks';
import { WorkerEngine } from './worker';

async function main() {
  const [dbPath, anchorPath, taskId, owner, idempotency, runtimeMode] = process.argv.slice(2);
  if (!dbPath || !anchorPath || !taskId || !owner || !idempotency) {
    console.error('usage: worker-cli <db> <anchor> <taskId> <owner> <idempotency>');
    process.exit(2);
  }
  if (runtimeMode === 'hang-process') { setInterval(() => { /* keep event loop alive */ }, 1000); await new Promise(() => { /* killed by parent timeout */ }); }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = openMulti3Db(dbPath);
  const audit = new AuditLog(db, anchorPath);
  const scheduler = new TaskScheduler(db, audit);
  const engine = new WorkerEngine(scheduler, new RuntimeExecutor(db));
  try {
    const result = await engine.runOnce(taskId, owner, idempotency, new ScriptedRuntime(runtimeMode === 'hang' ? 'hang' : 'ok'), { taskId, prompt: 'os-worker' });
    console.log(JSON.stringify({ ok: true, taskId, owner, result: result.text }));
    db.close();
    process.exit(0);
  } catch (error) {
    console.error(JSON.stringify({ ok: false, taskId, owner, error: (error as Error).message }));
    try { db.close(); } catch { /* ignore */ }
    process.exit(1);
  }
}
main().catch(error => { console.error(error); process.exit(1); });
