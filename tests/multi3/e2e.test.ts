import assert from 'node:assert/strict';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { ExamService } from '../../src/core/multi3/governance';
import { canonicalJson, sha256 } from '../../src/core/multi3/db';
import { AgentRuntime, RuntimeExecutor } from '../../src/core/multi3/runtime';
import { WorkerEngine } from '../../src/core/multi3/worker';

class FileWritingRuntime implements AgentRuntime {
  readonly id = 'e2e-file';
  readonly provider = 'scripted';
  readonly model = 'e2e';
  constructor(private readonly root: string) {}
  async run(): Promise<{ text: string }> {
    fs.mkdirSync(path.join(this.root, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(this.root, 'dist', 'app.exe'), 'MZ e2e');
    return { text: 'built dist/app.exe' };
  }
}

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-e2e-'));
  const ctx = createMulti3Context(path.join(root, 'db.sqlite'), path.join(root, 'anchor.json'));
  const exams = new ExamService(ctx.db, ctx.audit);
  const keys = crypto.generateKeyPairSync('ed25519');
  const pub = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  ctx.plans.createBoss('boss', pub); ctx.plans.createSession('session', 'boss', Date.now() + 120000);
  ctx.plans.createProject('p', 'P', root); ctx.plans.createRequirement('p', 'r', 'build exe');
  ctx.plans.freezeRequirement('r', 'rv', { goal: 'build exe' });
  ctx.agents.register('p', { id: 'dev', name: 'Dev', role: 'developer', examStatus: 'PENDING' });
  ctx.agents.register('p', { id: 'rev', name: 'Rev', role: 'reviewer', examStatus: 'PENDING' });
new AgentProfileService(ctx.db, ctx.audit).save({ agentId: 'dev', credentialId: new ExamService(ctx.db, ctx.audit).record('dev', 'developer', ExamService.PASS_ANSWERS).credentialId! });
new AgentProfileService(ctx.db, ctx.audit).save({ agentId: 'rev', credentialId: new ExamService(ctx.db, ctx.audit).record('rev', 'reviewer', ExamService.PASS_ANSWERS).credentialId! });
  const snapshot = {
    projectId: 'p', requirementVersionId: 'rv', goal: 'build exe',
    tasks: [
      { taskKey: 'T1', title: 'build', ownerAgentId: 'dev', dependsOn: [], acceptance: ['exe'], outputArtifacts: ['dist/app.exe'] },
      { taskKey: 'T2', title: 'verify', ownerAgentId: 'dev', dependsOn: ['T1'], acceptance: ['verified'], outputArtifacts: [] },
    ],
    expectedArtifacts: [{ path: 'dist/app.exe', minSize: 3 }],
  };
  const proposed = ctx.plans.propose('plan', snapshot);
  const planPayload = { approvalId: 'ap-plan', bossId: 'boss', sessionId: 'session', targetType: 'PLAN', targetId: proposed.planVersionId, targetHash: proposed.contentHash, purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: 'plan-n', issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
  ctx.approvals.create({ ...planPayload, signature: crypto.sign(null, Buffer.from(canonicalJson(planPayload)), keys.privateKey).toString('base64') });
  ctx.plans.approve(proposed.planVersionId, 'ap-plan');
  ctx.plans.activate(proposed.planVersionId);
  assert.equal(ctx.scheduler.refreshReady(proposed.planVersionId), 1);
  const t1 = `${proposed.planVersionId}:T1`;
  const t2 = `${proposed.planVersionId}:T2`;
  const engine = new WorkerEngine(ctx.scheduler, new RuntimeExecutor(ctx.db));
  await engine.runOnce(t1, 'worker', 'e2e-t1', new FileWritingRuntime(root), { taskId: t1, prompt: 'build' });
  assert.equal(ctx.scheduler.refreshReady(proposed.planVersionId), 1);
  const claim = ctx.scheduler.claim(t2, 'worker', 'e2e-t2');
  ctx.scheduler.complete(t2, claim.runId, claim.fencingToken, { verified: true });
  ctx.reviews.assign(proposed.planVersionId, t2, 'rev');
  ctx.reviews.submit(claim.runId, 'rev', 'APPROVED', { checked: true });
  assert.equal(fs.existsSync(path.join(root, 'dist', 'app.exe')), true);
  const delivery = ctx.delivery.verify(proposed.planVersionId, 'p', root);
  assert.equal(delivery.status, 'PASSED');
  const manifest = ctx.db.prepare('SELECT path,size,sha256 FROM actual_artifacts WHERE delivery_id=? ORDER BY path').all(delivery.deliveryId);
  const acceptPayload = { approvalId: 'ap-delivery', bossId: 'boss', sessionId: 'session', targetType: 'DELIVERY', targetId: delivery.deliveryId, targetHash: sha256(canonicalJson(manifest)), purpose: 'DELIVERY_ACCEPTANCE', decision: 'APPROVED' as const, nonce: 'delivery-n', issuedAt: Date.now(), expiresAt: Date.now() + 60000 };
  ctx.approvals.create({ ...acceptPayload, signature: crypto.sign(null, Buffer.from(canonicalJson(acceptPayload)), keys.privateKey).toString('base64') });
  ctx.delivery.accept(delivery.deliveryId, 'ap-delivery');
  const final = ctx.db.prepare('SELECT status FROM deliveries WHERE id=?').get(delivery.deliveryId) as any;
  assert.equal(final.status, 'DELIVERED');
  const trace = ctx.trace.traceDelivery(delivery.deliveryId);
  assert.equal(trace.delivery.status, 'DELIVERED');
  assert.equal(trace.artifacts.length, 1);
  assert.equal(trace.tasks.length, 2);
  assert.equal(trace.reviews.some((r: any) => r.decision === 'APPROVED'), true);
  console.log(JSON.stringify({ ok: true, traceArtifacts: trace.artifacts.length, traceTasks: trace.tasks.length, plan: proposed.planVersionId, tasks: ['COMPLETED', 'COMPLETED'], review: 'APPROVED', delivery: final.status, audit: ctx.audit.verify().ok }, null, 2));
}
main().catch(error => { console.error(error); process.exit(1); });
