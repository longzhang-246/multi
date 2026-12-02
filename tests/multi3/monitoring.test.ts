import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { openMulti3Db } from '../../src/core/multi3/db';
import { FaultPolicy, HealthMonitor, ProviderMonitor } from '../../src/core/multi3/monitoring';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-monitor-'));
const db = openMulti3Db(path.join(root, 'db.sqlite'));
const audit = new AuditLog(db, path.join(root, 'anchor.json'));
audit.append({ correlationId: 'boot', actorType: 'SYSTEM', action: 'BOOT', result: 'OK' });
const health = new HealthMonitor(db, audit);
const snap = health.snapshot();
assert.equal(snap.ok, true); assert.equal(snap.database.ok, true); assert.equal(snap.audit.ok, true);
async function main() {
const providers = new ProviderMonitor({
  ok: async () => ({ id: 'ok', available: true, authenticated: true }),
  down: async () => ({ id: 'down', available: false, authenticated: false, reason: 'no-key' }),
});
const p = await providers.snapshot();
assert.equal(p.ok, false); assert.equal(p.providers.length, 2);
const policy = new FaultPolicy();
assert.equal(policy.decide({ code: 'QUOTA_EXHAUSTED' }).action, 'PAUSE_PROVIDER');
assert.equal(policy.decide({ code: 'NETWORK_TIMEOUT', attempts: 0, maxAttempts: 3 }).action, 'RETRY');
assert.equal(policy.decide({ code: 'NETWORK_TIMEOUT', attempts: 3, maxAttempts: 3 }).action, 'BLOCK_TASK');
assert.equal(policy.decide({ code: 'PERMISSION_DENIED' }).action, 'ABORT');
assert.equal(policy.decide({ code: 'UNKNOWN' }).action, 'BLOCK_TASK');
console.log(JSON.stringify({ ok: true, health: snap, providers: p, fault: policy.decide({ code: 'NETWORK_TIMEOUT', attempts: 1 }) }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
