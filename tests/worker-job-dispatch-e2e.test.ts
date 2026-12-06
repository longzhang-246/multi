import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { ExamService } from '../src/core/multi3/governance';
import { AgentProfileService } from '../src/core/multi3/agent-profiles';
import { WorkerJobDispatch } from '../src/core/multi3/worker-job-dispatch';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';

test('prepared worker job dispatches only after a valid BOSS signature', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-job-e2e-'));
  const projectRoot = path.join(root, 'project');
  fs.mkdirSync(projectRoot);
  fs.writeFileSync(path.join(projectRoot, 'package.json'), JSON.stringify({ name: 'job-e2e', scripts: { build: 'node -e 0' } }));
  const ctx = createMulti3Context(path.join(root, 'db.sqlite'));
  try {
    const projectId = ctx.projects.create('P', projectRoot, '');
    ctx.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', projectId, 'goal', Date.now());
    ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
    ctx.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', projectId, 'rv', Date.now());
    ctx.db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
    ctx.db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PENDING','[]')").run();
    ctx.db.prepare('INSERT INTO project_agents VALUES (?,?)').run(projectId, 'dev');
    const credential = new ExamService(ctx.db, ctx.audit).record('dev', 'developer', ExamService.PASS_ANSWERS, { provider: 'scripted', model: 'fixture', modelVersion: '1' }).credentialId!;
    new AgentProfileService(ctx.db, ctx.audit).save({ agentId: 'dev', credentialId: credential });
    ctx.db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('task','pv','T','Build','dev','[]','[]','READY')").run();
    const keys = crypto.generateKeyPairSync('ed25519');
    ctx.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
    ctx.plans.createSession('boss-session', 'boss', Date.now() + 60_000);
    const planPayload = { approvalId: 'plan-approval', bossId: 'boss', sessionId: 'boss-session', targetType: 'PLAN', targetId: 'pv', targetHash: 'h', purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60_000 };
    ctx.approvals.create({ ...planPayload, signature: crypto.sign(null, Buffer.from(canonicalJson(planPayload)), keys.privateKey).toString('base64') });
    ctx.plans.approve('pv', 'plan-approval');
    ctx.plans.activate('pv');
    const claim = ctx.scheduler.claim('task', 'node', 'job-e2e-key', 900_000);
    const fingerprint = Array.from({ length: 32 }, () => 'AA').join(':');
    const nodeHash = ctx.executionNodes.register({
      id: 'node', endpoint: 'https://node.invalid', certificateFingerprint: fingerprint,
      isolationEvidenceSha256: 'a'.repeat(64), capabilities: ['execution.windows-vm'],
      workerPackageSha256: 'b'.repeat(64), projectId,
    });
    const nodePayload = { approvalId: 'node-approval', bossId: 'boss', sessionId: 'boss-session', targetType: 'EXECUTION_NODE', targetId: 'node', targetHash: nodeHash, purpose: 'ENABLE_ISOLATED_EXECUTION', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60_000 };
    ctx.approvals.create({ ...nodePayload, signature: crypto.sign(null, Buffer.from(canonicalJson(nodePayload)), keys.privateKey).toString('base64') });
    ctx.executionNodes.approve('node', 'node-approval');
    ctx.executionNodes.heartbeat('node', fingerprint);
    const prepared = new WorkerJobDispatch(ctx).prepare({
      projectId, taskId: 'task', runId: claim.runId, nodeId: 'node', templateId: 'node-build',
      executable: '', args: [], allowedPaths: [], timeoutMs: 0, network: 'deny', budgetCents: 0,
      bossId: 'boss', sessionId: 'boss-session',
    });
    assert.equal(prepared.grant.snapshotSha256, sha256(canonicalJson(prepared.files.map((file) => ({ path: file.path, size: file.size, sha256: file.sha256 })))));
    const signature = crypto.sign(null, Buffer.from(prepared.approvalCanonical), keys.privateKey).toString('base64');
    const queued = new WorkerJobDispatch(ctx).dispatch({ grant: prepared.grant, grantHash: prepared.grantHash, approvalPayload: prepared.approvalPayload, files: prepared.files, signature });
    assert.equal(queued.runId, claim.runId);
    assert.equal(ctx.workerTasks.status(claim.runId).dispatchStatus, 'QUEUED');
    ctx.db.prepare("UPDATE worker_task_queue SET status='DISPATCHED',created_at=0 WHERE run_id=?").run(claim.runId);
    const recovered = ctx.workerTasks.recoverStale(1000);
    assert.equal(recovered.requeued, 1);
    assert.equal(ctx.workerTasks.status(claim.runId).dispatchStatus, 'QUEUED');
    ctx.db.prepare("UPDATE worker_task_queue SET status='DISPATCHED',created_at=0 WHERE run_id=?").run(claim.runId);
    ctx.db.prepare("INSERT INTO worker_execution_starts (run_id,attempt_id,node_id,grant_hash,started_at) VALUES (?,?,?,?,?)").run(claim.runId, 'attempt-stale', 'node', prepared.grantHash, Date.now());
    const reviewed = ctx.workerTasks.recoverStale(1000);
    assert.equal(reviewed.reviews, 1);
    assert.equal(ctx.workerTasks.status(claim.runId).dispatchStatus, 'DISPATCHED');
    assert.ok(ctx.workerTasks.recoveryReviews().some((row: any) => row.runId === claim.runId));
  } finally {
    ctx.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
