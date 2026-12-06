import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { SecretStore } from '../src/core/multi3/secret-store';

test('secret store keeps keys out of plaintext and returns stable 32-byte keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-secret-store-'));
  const ctx = createMulti3Context(path.join(dir, 'db.sqlite'));
  try {
    const store = new SecretStore(ctx.db);
    const first = store.key('worker');
    assert.equal(first.length, 32);
    assert.deepEqual(store.key('worker'), first);
    const cipher = fs.readFileSync(path.join(dir, 'keys', 'worker.key'), 'utf8');
    assert.equal(cipher.includes(first.toString('hex')), false);
    const pem = store.privateKeyPem('signing');
    assert.match(pem, /BEGIN PRIVATE KEY/);
    const publicKey = crypto.createPublicKey(pem).export({ type: 'spki', format: 'pem' }).toString();
    assert.equal(store.publicKeyPem('signing'), publicKey);
  } finally {
    ctx.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
