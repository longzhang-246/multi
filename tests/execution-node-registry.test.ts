import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson } from '../src/core/multi3/db';
import { ExecutionNodeRegistry } from '../src/core/multi3/execution-nodes';

test('node approval binds configuration, consumes signed BOSS approval and persists revocation', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-node-registry-'));
  const context = createMulti3Context(path.join(folder, 'db.sqlite'));
  try {
    const registry = new ExecutionNodeRegistry(context.db, context.approvals, context.audit);
    const fingerprint = Array(32).fill('AB').join(':');
    const hash = registry.register({
      id: 'vm-a', endpoint: 'https://vm-a.invalid/execute', certificateFingerprint: fingerprint,
      isolationEvidenceSha256: 'a'.repeat(64), capabilities: ['node'],
    });
    assert.throws(() => registry.requireOnline('vm-a'), /UNAVAILABLE/);
    assert.throws(() => registry.heartbeat('vm-a', fingerprint), /AUTHENTICATION_DENIED/);
    assert.throws(() => registry.approve('vm-a', 'forged'), /APPROVAL_NOT_FOUND/);
    const keys = crypto.generateKeyPairSync('ed25519');
    context.plans.createBoss('boss', keys.publicKey.export({type:'spki',format:'pem'}).toString());
    context.plans.createSession('session', 'boss', Date.now() + 60000);
    const payload = {
      approvalId: 'approval', bossId: 'boss', sessionId: 'session',
      targetType: 'EXECUTION_NODE', targetId: 'vm-a', targetHash: hash,
      purpose: 'ENABLE_ISOLATED_EXECUTION', decision: 'APPROVED' as const,
      nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000,
    };
    context.approvals.create({...payload,
      signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64')});
    registry.approve('vm-a', 'approval');
    assert.throws(() => registry.requireOnline('vm-a'), /UNAVAILABLE/);
    assert.throws(() => registry.heartbeat('vm-a', 'wrong-cert'), /AUTHENTICATION_DENIED/);
    registry.heartbeat('vm-a', fingerprint);
    assert.equal(registry.requireOnline('vm-a').id, 'vm-a');
    assert.throws(() => registry.approve('vm-a', 'approval'), /NOT_PENDING/);
    registry.revoke('vm-a');
    const reopened = new ExecutionNodeRegistry(context.db, context.approvals, context.audit);
    assert.throws(() => reopened.requireOnline('vm-a'), /UNAVAILABLE/);
    assert.throws(() => reopened.heartbeat('vm-a', fingerprint), /AUTHENTICATION_DENIED/);
    assert.equal(context.audit.verify().ok, true);
  } finally {
    context.db.close();
    fs.rmSync(folder, {recursive:true});
  }
});
