import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectLogStore } from '../src/core/project-log';
import { LogConsistencyGuard } from '../src/core/log-consistency';

test('R20：Integrator reserve/complete/release 幂等', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'integrator-claim-'));
  const guard = new LogConsistencyGuard(new ProjectLogStore(dir, 'p'), dir);
  const first = guard.reserveIntegration('p:plan-1');
  assert.equal(first.claimed, true);
  assert.equal(guard.reserveIntegration('p:plan-1').claimed, false);
  guard.completeIntegration('p:plan-1', 'abc123');
  const after = guard.reserveIntegration('p:plan-1');
  assert.equal(after.claimed, false);
  assert.equal(after.commit, 'abc123');
  guard.releaseIntegration('p:plan-1');
  assert.equal(guard.reserveIntegration('p:plan-1').claimed, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
