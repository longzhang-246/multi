import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AuditLog } from '../../src/core/multi3/audit';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { openMulti3Db } from '../../src/core/multi3/db';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-audit-anchor-'));
  const dbPath = path.join(root, 'db.sqlite');
  const anchorPath = path.join(root, 'audit.anchor.jsonl');
  const db = openMulti3Db(dbPath);
  const audit = new AuditLog(db, anchorPath);
  for (let i = 1; i <= 3; i += 1) audit.append({ correlationId: `c${i}`, actorType: 'SYSTEM', action: `ACTION_${i}`, result: 'OK' });
  assert.equal(audit.verify().ok, true);
  return { root, dbPath, anchorPath, db, audit };
}

function disableAuditGuards(db: any): void {
  for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name='audit_events'").all() as any[]) db.prepare(`DROP TRIGGER "${row.name}"`).run();
}
function lines(anchorPath: string): any[] { return fs.readFileSync(anchorPath, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)); }
function writeLines(anchorPath: string, entries: any[]): void { fs.writeFileSync(anchorPath, entries.map(entry => JSON.stringify(entry)).join('\n') + '\n', 'utf8'); }

{
  const { db, audit } = setup();
  disableAuditGuards(db);
  db.prepare("UPDATE audit_events SET action='TAMPERED' WHERE rowid=2").run();
  assert.equal(audit.verify().ok, false);
  assert.match(String(audit.verify().reason), /EVENT_HASH_MISMATCH/);
}
{
  const { db, audit } = setup();
  disableAuditGuards(db);
  db.prepare('DELETE FROM audit_events WHERE rowid=2').run();
  assert.equal(audit.verify().ok, false);
}
{
  const { db, audit } = setup();
  disableAuditGuards(db);
  db.prepare("UPDATE audit_events SET prev_hash='forged' WHERE rowid=2").run();
  assert.equal(audit.verify().ok, false);
  assert.match(String(audit.verify().reason), /PREV_HASH_MISMATCH/);
}
{
  const { db, audit } = setup();
  disableAuditGuards(db);
  db.prepare("UPDATE audit_events SET event_hash='forged' WHERE rowid=2").run();
  assert.equal(audit.verify().ok, false);
  assert.match(String(audit.verify().reason), /EVENT_HASH_MISMATCH/);
}
{
  const { anchorPath, audit } = setup();
  const entries = lines(anchorPath);
  entries[entries.length - 1].record.lastHash = 'forged';
  writeLines(anchorPath, entries);
  assert.equal(audit.verify().ok, false);
  assert.match(String(audit.verify().reason), /ANCHOR_SIGNATURE_INVALID/);
}
{
  const { anchorPath, audit } = setup();
  const entries = lines(anchorPath);
  writeLines(anchorPath, entries.slice(0, -1));
  assert.equal(audit.verify().ok, false);
  assert.match(String(audit.verify().reason), /ANCHOR_MISMATCH/);
}
{
  const { anchorPath, audit } = setup();
  fs.writeFileSync(anchorPath, JSON.stringify({ lastHash: 'legacy' }) + '\n', 'utf8');
  assert.equal(audit.verify().ok, false);
  assert.match(String(audit.verify().reason), /ANCHOR_LEGACY_UNSIGNED/);
}
{
  const { db, dbPath, anchorPath } = setup();
  disableAuditGuards(db);
  const oldAnchor = fs.readFileSync(anchorPath);
  db.prepare("UPDATE audit_events SET action='BOTH_TAMPERED' WHERE rowid=1").run();
  fs.writeFileSync(anchorPath, oldAnchor);
  assert.equal(new AuditLog(db, anchorPath).verify().ok, false);
  assert.throws(() => createMulti3Context(dbPath, anchorPath), /AUDIT_INTEGRITY/);
}
console.log(JSON.stringify({ ok: true, detected: ['event-tamper', 'delete', 'prev-hash', 'event-hash', 'anchor-signature', 'anchor-truncate', 'legacy-anchor', 'both', 'startup-refusal'] }, null, 2));
