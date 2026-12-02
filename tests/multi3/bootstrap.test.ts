import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';

const Database = require('better-sqlite3');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-bootstrap-'));

const futurePath = path.join(root, 'future.db');
const future = new Database(futurePath);
future.exec("CREATE TABLE m3_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO m3_meta VALUES ('schema_version', '999')");
future.close();
const original = fs.readFileSync(futurePath);
assert.throws(() => createMulti3Context(futurePath), /M3 schema version mismatch: 999/);
assert.deepEqual(fs.readFileSync(futurePath), original, 'Unsupported database must remain byte-for-byte intact');
assert.equal(fs.existsSync(path.join(root, 'audit.anchor.json')), false);

const brokenPath = path.join(root, 'broken.db');
const broken = new Database(brokenPath);
broken.exec('CREATE TABLE file_reservations (id TEXT PRIMARY KEY)');
broken.close();
assert.throws(() => createMulti3Context(brokenPath), /no such column: project_id/);
const inspected = new Database(brokenPath, { readonly: true });
assert.equal(inspected.prepare("SELECT COUNT(*) FROM sqlite_master WHERE name='m3_meta'").pluck().get(), 0);
inspected.close();

const ctx = createMulti3Context(path.join(root, 'multi3.db'), path.join(root, 'audit.anchor.json'));
assert.equal(ctx.db.pragma('foreign_keys', { simple: true }), 1);
assert.ok(ctx.plans && ctx.scheduler && ctx.reviews && ctx.delivery && ctx.recovery);
ctx.audit.append({ correlationId: 'boot', actorType: 'SYSTEM', action: 'BOOT', result: 'OK' });
const recovery = ctx.recovery.run();
assert.equal(recovery.ok, true);
console.log(JSON.stringify({ ok: true, services: Object.keys(ctx).length, recovery, audit: ctx.audit.verify().ok }, null, 2));
ctx.db.close();
fs.rmSync(root, { recursive: true });
