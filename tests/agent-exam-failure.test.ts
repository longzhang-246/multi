import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson } from '../src/core/multi3/json-hash';
import { ROLE_PERMISSIONS } from '../src/core/multi3/agents';

test('failed exam agents cannot claim development work and renamed roles do not widen permissions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-exam-failure-'));
  const projectRoot = path.join(dir, 'project');
  fs.mkdirSync(projectRoot);
  const ctx = createMulti3Context(path.join(dir, 'db.sqlite'));
  try {
    const projectId = ctx.projects.create('P', projectRoot, '');
    ctx.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', projectId, 'goal', Date.now());
    ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
    ctx.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', projectId, 'rv', Date.now());
    ctx.db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
    ctx.db.prepare("INSERT INTO agents VALUES ('failed','Failed','developer','FAILED','[]')").run();
    ctx.db.prepare('INSERT INTO project_agents VALUES (?,?)').run(projectId, 'failed');
    ctx.db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('task','pv','T','Dev','failed','[]','[]','READY')").run();
    const keys = crypto.generateKeyPairSync('ed25519');
    ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
    ctx.plans.createSession('session', 'boss', Date.now() + 60000);
    const payload = { approvalId: 'approval', bossId: 'boss', sessionId: 'session', targetType: 'PLAN', targetId: 'pv', targetHash: 'h', purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
    ctx.approvals.create({ ...payload, signature: crypto.sign(null, Buffer.from(canonicalJson(payload)), keys.privateKey).toString('base64') });
    ctx.plans.approve('pv', 'approval');
    ctx.plans.activate('pv');
    assert.throws(() => ctx.scheduler.claim('task', 'node', 'exam-failure'), /OWNER_NOT_QUALIFIED/);
    assert.equal(ROLE_PERMISSIONS.ui_designer.includes('task.execute'), false);
    assert.equal(ROLE_PERMISSIONS.clerk.includes('file.write'), false);
  } finally {
    ctx.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
