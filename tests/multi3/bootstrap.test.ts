import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-bootstrap-'));
const ctx = createMulti3Context(path.join(root, 'multi3.db'), path.join(root, 'audit.anchor.json'));
assert.equal(ctx.db.pragma('foreign_keys', { simple: true }), 1);
assert.ok(ctx.plans && ctx.scheduler && ctx.reviews && ctx.delivery && ctx.recovery);
ctx.audit.append({ correlationId: 'boot', actorType: 'SYSTEM', action: 'BOOT', result: 'OK' });
const recovery = ctx.recovery.run();
assert.equal(recovery.ok, true);
console.log(JSON.stringify({ ok: true, services: Object.keys(ctx).length, recovery, audit: ctx.audit.verify().ok }, null, 2));
