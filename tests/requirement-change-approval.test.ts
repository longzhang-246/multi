import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson } from '../src/core/multi3/json-hash';

test('frozen requirement changes only through an approved change request', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-req-change-'));
  const ctx = createMulti3Context(path.join(dir, 'db.sqlite'));
  try {
    ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', dir, Date.now());
    ctx.db.prepare("INSERT INTO requirements VALUES ('r','p','original',?)").run(Date.now());
    ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{\"goal\":\"original\"}','FROZEN',?)").run(Date.now());
    const change = ctx.requirements.createChange('r', 'agent', 'new requirement', { goal: 'changed' });
    assert.equal((ctx.db.prepare('SELECT status FROM requirement_versions WHERE id=?').get('rv') as any).status, 'FROZEN');
    assert.equal((ctx.db.prepare('SELECT status FROM requirement_change_requests WHERE id=?').get(change.id) as any).status, 'PENDING');
    const keys = crypto.generateKeyPairSync('ed25519');
    ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
    ctx.plans.createSession('session', 'boss', Date.now() + 60000);
    const payload = { approvalId: 'change-approval', bossId: 'boss', sessionId: 'session', targetType: 'CHANGE_REQUEST', targetId: change.id, targetHash: change.proposedHash, purpose: 'REQUIREMENT_CHANGE', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
    ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
    const result = ctx.requirements.approve(change.id, payload.approvalId);
    assert.ok(result.newVersionId);
    assert.equal((ctx.db.prepare('SELECT status FROM requirement_versions WHERE id=?').get('rv') as any).status, 'SUPERSEDED');
    assert.equal((ctx.db.prepare('SELECT status FROM requirement_versions WHERE id=?').get(result.newVersionId) as any).status, 'FROZEN');
  } finally {
    ctx.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
