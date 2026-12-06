import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson } from '../src/core/multi3/json-hash';

test('plan cannot activate before the requirement version is frozen', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-req-freeze-'));
  const ctx = createMulti3Context(path.join(dir, 'db.sqlite'));
  try {
    ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', dir, Date.now());
    ctx.db.prepare("INSERT INTO requirements VALUES ('r','p','goal',?)").run(Date.now());
    ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','DRAFT',?)").run(Date.now());
    ctx.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
    ctx.db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
    const keys = crypto.generateKeyPairSync('ed25519');
    ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
    ctx.plans.createSession('session', 'boss', Date.now() + 60000);
    const payload = { approvalId: 'a', bossId: 'boss', sessionId: 'session', targetType: 'PLAN', targetId: 'pv', targetHash: 'h', purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
    ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
    ctx.plans.approve('pv', 'a');
    assert.throws(() => ctx.plans.activate('pv'), /REQUIREMENT_NOT_FROZEN/);
  } finally {
    ctx.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
