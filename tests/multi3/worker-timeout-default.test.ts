import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openMulti3Db } from '../../src/core/multi3/db';
import { RuntimeSettingsService } from '../../src/core/multi3/settings3';
import { spawnWorkerProcess } from '../../src/core/multi3/worker-manager';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-default-timeout-'));
  const dbPath = path.join(root, 'db.sqlite');
  const db = openMulti3Db(dbPath);
  new RuntimeSettingsService(db).save({ timeoutMs: 1000 });
  db.close();
  const started = Date.now();
  await assert.rejects(() => spawnWorkerProcess({
    dbPath, anchorPath: path.join(root, 'anchor.json'), taskId: 't', owner: 'w',
    idempotencyKey: 'default-timeout', runtimeMode: 'hang-process',
  }), /WORKER_TIMEOUT/);
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 700, `timeout too early: ${elapsed}`);
  assert.ok(elapsed < 8000, `timeout too late: ${elapsed}`);
  console.log(JSON.stringify({ ok: true, elapsedMs: elapsed, source: 'settings3.timeoutMs', explicitOverride: false }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
