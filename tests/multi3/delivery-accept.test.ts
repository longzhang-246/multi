import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Multi3Api } from '../../src/core/multi3/api';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../../src/core/multi3/db';

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-accept-'));
  fs.writeFileSync(path.join(root, 'result.txt'), 'delivered content');
  const ctx = createMulti3Context(path.join(root, 'db.sqlite'), path.join(root, 'anchor.json'));
  ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p', 'P', root, Date.now());
  ctx.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r','p','goal',Date.now());
  ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
  ctx.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan','p','rv',Date.now());
  ctx.db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
  ctx.db.prepare("INSERT INTO expected_artifacts (id,plan_version_id,path,required,min_size,sha256) VALUES ('ea','pv','result.txt',1,1,?)").run(sha256('delivered content'));
  ctx.db.prepare("INSERT INTO deliveries (id,project_id,plan_version_id,status,evidence_json) VALUES ('d','p','pv','PASSED','{}')").run();
  ctx.db.prepare("INSERT INTO actual_artifacts (id,delivery_id,path,sha256,size,verified_at) VALUES ('a','d','result.txt',?,?,?)").run(sha256('delivered content'), Buffer.byteLength('delivered content'), Date.now());
  const artifacts = ctx.db.prepare('SELECT path,size,sha256 FROM actual_artifacts WHERE delivery_id=? ORDER BY path').all('d');
  const keys = crypto.generateKeyPairSync('ed25519');
  const pub = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  ctx.db.prepare("INSERT INTO boss_identities VALUES ('b',?,'ACTIVE',?)").run(pub, Date.now());
  ctx.db.prepare("INSERT INTO boss_sessions VALUES ('s','b',?,NULL)").run(Date.now() + 60000);
  const payload = { approvalId: 'ap', bossId: 'b', sessionId: 's', targetType: 'DELIVERY', targetId: 'd', targetHash: sha256(canonicalJson(artifacts)), purpose: 'DELIVERY_ACCEPTANCE', decision: 'APPROVED' as const, nonce: 'n', issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
  ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
  const response = new Multi3Api(ctx).handle({ method: 'POST', pathname: '/api/v3/deliveries/d/accept', body: { approvalId: 'ap' }, actor: { type: 'BOSS', id: 'b', role: 'BOSS' } });
  assert.equal(response.status, 200, JSON.stringify(response));
  const delivery = ctx.db.prepare("SELECT status,accepted_by FROM deliveries WHERE id='d'").get() as any;
  assert.equal(delivery.status, 'DELIVERED'); assert.equal(delivery.accepted_by, 'b');
  console.log(JSON.stringify({ ok: true, status: response.status, delivery }, null, 2));
  ctx.db.close();
}
main().catch(error => { console.error(error); process.exit(1); });
