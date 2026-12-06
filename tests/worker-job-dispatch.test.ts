import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { Multi3Api } from '../src/core/multi3/api';

test('worker job API requires BOSS and rejects unbinding grants before any dispatch', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-job-api-'));
  const ctx = createMulti3Context(path.join(dir, 'db.sqlite'));
  try {
    const api = new Multi3Api(ctx);
    const ai = api.handle({ method: 'POST', pathname: '/api/v3/worker-jobs/prepare', actor: { type: 'AI', id: 'a', role: 'AGENT' }, body: {} });
    assert.equal(ai.status, 403);
    const boss = api.handle({
      method: 'POST', pathname: '/api/v3/worker-jobs/prepare',
      actor: { type: 'BOSS', id: 'boss', role: 'BOSS' },
      body: { projectId: 'p', taskId: 't', runId: 'r', nodeId: 'n', executable: 'node.exe', args: [], allowedPaths: ['out.txt'], timeoutMs: 1000, network: 'deny', budgetCents: 0, bossId: 'boss', sessionId: 's' },
    });
    assert.equal(boss.status, 409);
    assert.match((boss.body as any).error, /WORKER_RUN_BINDING_INVALID/);
    const dispatch = api.handle({
      method: 'POST', pathname: '/api/v3/worker-jobs/dispatch',
      actor: { type: 'BOSS', id: 'boss', role: 'BOSS' },
      body: { grant: {}, grantHash: 'x', approvalPayload: {}, files: [], signature: 'x' },
    });
    assert.equal(dispatch.status, 409);
    assert.match((dispatch.body as any).error, /WORKER_APPROVAL_BINDING_INVALID/);
  } finally {
    ctx.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
