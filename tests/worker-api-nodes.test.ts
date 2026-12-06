import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Multi3Api } from '../src/core/multi3/api';
import { createMulti3Context } from '../src/core/multi3/bootstrap';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-node-api-'));
  const ctx = createMulti3Context(path.join(root, 'db.sqlite'), path.join(root, 'anchor.json'));
  const keys = crypto.generateKeyPairSync('ed25519');
  ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
  ctx.plans.createSession('boss-session', 'boss', Date.now() + 60000);
  ctx.executionNodes.register({
    id: 'node-api-test', endpoint: 'https://192.0.2.1:9446',
    certificateFingerprint: 'AA:'.repeat(31) + 'AA',
    capabilities: ['heartbeat', 'execution.windows-vm'], projectId: 'p',
    workerPackageSha256: 'a'.repeat(64), isolationEvidenceSha256: 'b'.repeat(64),
  });
  const api = new Multi3Api(ctx);
  const boss = { type: 'BOSS' as const, id: 'boss', role: 'BOSS' as const };
  const list = api.handle({ method: 'GET', pathname: '/api/v3/execution-nodes', actor: boss });
  assert.equal(list.status, 200);
  assert.equal(list.body.nodes.length, 1);
  assert.equal(list.body.nodes[0].id, 'node-api-test');
  assert.equal(list.body.nodes[0].status, 'PENDING');
  assert.equal(list.body.nodes[0].capabilities.includes('execution.windows-vm'), true);
  const denied = api.handle({ method: 'GET', pathname: '/api/v3/execution-nodes', actor: { type: 'AI', id: 'worker', role: 'AGENT' } });
  assert.equal(denied.status, 403);
  console.log(JSON.stringify({ ok: true, node: list.body.nodes[0].id, denied: denied.status }, null, 2));
  ctx.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
