import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Multi3Api } from '../../src/core/multi3/api';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../../src/core/multi3/db';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-delivery-'));
  const projectRoot = path.join(root, 'project'); fs.mkdirSync(projectRoot);
  fs.writeFileSync(path.join(projectRoot, 'result.txt'), 'delivered content');
  const ctx = createMulti3Context(path.join(root, 'db.sqlite'), path.join(root, 'anchor.json'));
  ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', projectRoot, Date.now());
  ctx.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', 'p', 'goal', Date.now());
  ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  ctx.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', 'p', 'rv', Date.now());
  ctx.db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  ctx.db.prepare("INSERT INTO expected_artifacts (id,plan_version_id,path,required,min_size,sha256) VALUES ('ea','pv','result.txt',1,1,?)").run(sha256('delivered content'));
  const keys = crypto.generateKeyPairSync('ed25519');
  ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
  ctx.plans.createSession('boss-session', 'boss', Date.now() + 600000);
  const api = new Multi3Api(ctx);
  const verify = api.handle({ method: 'POST', pathname: '/api/v3/projects/p/deliveries/verify', body: { planVersionId: 'pv' }, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } });
  assert.equal(verify.status, 200, JSON.stringify(verify));
  assert.equal(verify.body.status, 'PASSED');
  const deliveryId = verify.body.deliveryId;
  const artifacts = ctx.db.prepare('SELECT path,size,sha256 FROM actual_artifacts WHERE delivery_id=? ORDER BY path').all(deliveryId);
  const payload = { approvalId: crypto.randomUUID(), bossId: 'boss', sessionId: 'boss-session', targetType: 'DELIVERY', targetId: deliveryId, targetHash: sha256(canonicalJson(artifacts)), purpose: 'DELIVERY_ACCEPTANCE', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
  ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
  const accept = api.handle({ method: 'POST', pathname: `/api/v3/deliveries/${deliveryId}/accept`, body: { approvalId: payload.approvalId }, actor: { type: 'BOSS', id: 'boss', role: 'BOSS' } });
  assert.equal(accept.status, 200, JSON.stringify(accept));
  assert.equal((ctx.db.prepare('SELECT status FROM deliveries WHERE id=?').get(deliveryId) as any).status, 'DELIVERED');
  console.log(JSON.stringify({ ok: true, deliveryId, verified: 'PASSED', accepted: 'DELIVERED' }, null, 2));
  ctx.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
