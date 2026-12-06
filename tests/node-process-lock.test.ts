import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NodeProcessLock } from '../src/worker/process-lock';

test('node process lock rejects duplicate owners and can be reacquired after release', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-node-lock-'));
  try {
    const first = new NodeProcessLock(dir);
    assert.match(first.startFileTime, /^\d+$/);
    assert.throws(() => new NodeProcessLock(dir), /EEXIST|still running/);
    first.release();
    const second = new NodeProcessLock(dir);
    assert.notEqual(second.session, first.session);
    second.release();
    assert.equal(fs.existsSync(path.join(dir, 'node.lock')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
