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

test('R23：fingerprint 冲突拒绝', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'integrator-claim-'));
  const guard = new LogConsistencyGuard(new ProjectLogStore(dir, 'p'), dir);
  assert.equal(guard.reserveIntegration('p:fp', 'fingerprint-a').claimed, true);
  const conflict = guard.reserveIntegration('p:fp', 'fingerprint-b');
  assert.equal(conflict.claimed, false);
  assert.equal(conflict.conflict, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R23：空/损坏 Claim 不返回可集成', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'integrator-claim-'));
  const guard = new LogConsistencyGuard(new ProjectLogStore(dir, 'p'), dir);
  const claimDir = path.join(dir, 'integration-claims');
  fs.mkdirSync(claimDir, { recursive: true });
  fs.writeFileSync(path.join(claimDir, 'p_corrupt.json'), '', 'utf8');
  const corrupt = guard.reserveIntegration('p:corrupt', 'fp');
  assert.equal(corrupt.claimed, false);
  assert.equal(corrupt.state, 'CORRUPT');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('R23：仅残留 tmp 文件不阻断新 claim', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'integrator-claim-'));
  const guard = new LogConsistencyGuard(new ProjectLogStore(dir, 'p'), dir);
  const claimDir = path.join(dir, 'integration-claims');
  fs.mkdirSync(claimDir, { recursive: true });
  fs.writeFileSync(path.join(claimDir, 'p_tmp.json.tmp'), 'partial', 'utf8');
  assert.equal(guard.reserveIntegration('p:tmp', 'fp').claimed, true);
  fs.rmSync(dir, { recursive: true, force: true });
});
