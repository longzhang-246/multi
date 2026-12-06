import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { createWorkerControlServer } from '../src/core/multi3/worker-control-server';
import { ExamService } from '../src/core/multi3/governance';
import { AgentProfileService } from '../src/core/multi3/agent-profiles';
import { WorkerJobDispatch } from '../src/core/multi3/worker-job-dispatch';
import { canonicalJson } from '../src/core/multi3/json-hash';

test('controller mTLS node executes a signed job and returns its result', { timeout: 30000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-job-node-'));
  const projectRoot = path.join(root, 'project');
  fs.mkdirSync(path.join(projectRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'src', 'run.js'), "require('fs').writeFileSync('out.txt','x'.repeat(200000))\n");
  const context = createMulti3Context(path.join(root, 'db.sqlite'));
  const certFile = path.resolve('tests/fixtures/executor-tls/cert.pem');
  const keyFile = path.resolve('tests/fixtures/executor-tls/key.pem');
  const cert = fs.readFileSync(certFile, 'utf8');
  const key = fs.readFileSync(keyFile, 'utf8');
  const fingerprint = new crypto.X509Certificate(cert).fingerprint256;
  const control = createWorkerControlServer(context, { cert, key, ca: cert });
  await new Promise<void>((resolve) => control.listen(0, '127.0.0.1', resolve));
  let child: ReturnType<typeof spawn> | null = null;
  try {
    const projectId = context.projects.create('P', projectRoot, '');
    context.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('r', projectId, 'goal', Date.now());
    context.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,'h','{}','FROZEN',?)").run(Date.now());
    context.db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run('plan', projectId, 'rv', Date.now());
    context.db.prepare("INSERT INTO plan_versions VALUES ('pv','plan',1,'h','{}','PROPOSED',?)").run(Date.now());
    context.db.prepare("INSERT INTO agents VALUES ('dev','Dev','developer','PENDING','[]')").run();
    context.db.prepare('INSERT INTO project_agents VALUES (?,?)').run(projectId, 'dev');
    const credential = new ExamService(context.db, context.audit).record('dev', 'developer', ExamService.PASS_ANSWERS, { provider: 'scripted', model: 'fixture', modelVersion: '1' }).credentialId!;
    new AgentProfileService(context.db, context.audit).save({ agentId: 'dev', credentialId: credential });
    context.db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES ('task','pv','T','Run','dev','[]','[]','READY')").run();
    const keys = crypto.generateKeyPairSync('ed25519');
    context.plans.createBoss('boss', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString());
    context.plans.createSession('boss-session', 'boss', Date.now() + 60_000);
    const planPayload = { approvalId: 'plan-approval', bossId: 'boss', sessionId: 'boss-session', targetType: 'PLAN', targetId: 'pv', targetHash: 'h', purpose: 'PLAN_APPROVAL', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60_000 };
    context.approvals.create({ ...planPayload, signature: crypto.sign(null, Buffer.from(canonicalJson(planPayload)), keys.privateKey).toString('base64') });
    context.plans.approve('pv', 'plan-approval');
    context.plans.activate('pv');
    const claim = context.scheduler.claim('task', 'node', 'node-job-e2e', 900_000);
    const nodeHash = context.executionNodes.register({
      id: 'node', endpoint: 'https://node.invalid', certificateFingerprint: fingerprint,
      isolationEvidenceSha256: 'a'.repeat(64), capabilities: ['execution.windows-vm'],
      workerPackageSha256: 'b'.repeat(64), projectId,
    });
    const nodeApproval = { approvalId: 'node-approval', bossId: 'boss', sessionId: 'boss-session', targetType: 'EXECUTION_NODE', targetId: 'node', targetHash: nodeHash, purpose: 'ENABLE_ISOLATED_EXECUTION', decision: 'APPROVED' as const, nonce: crypto.randomUUID(), issuedAt: Date.now(), expiresAt: Date.now() + 60_000 };
    context.approvals.create({ ...nodeApproval, signature: crypto.sign(null, Buffer.from(canonicalJson(nodeApproval)), keys.privateKey).toString('base64') });
    context.executionNodes.approve('node', 'node-approval');

    const nativeDir = path.join(root, 'native');
    fs.mkdirSync(nativeDir);
    fs.copyFileSync(path.resolve('dist/native/auto-runner-launcher.exe'), path.join(nativeDir, 'auto-runner-launcher.exe'));
    const configurationFile = path.join(root, 'node.json');
    fs.writeFileSync(configurationFile, JSON.stringify({
      nodeId: 'node', controllerUrl: 'https://localhost:' + (control.address() as import('node:net').AddressInfo).port,
      controllerFingerprint: fingerprint, certificateFile: certFile, privateKeyFile: keyFile, caFile: certFile,
      receiveTasks: true, runJobs: true,
    }));
    child = spawn(process.execPath, [path.resolve('dist/src/worker/node-agent.js'), configurationFile], {
      env: { ...process.env, LOCALAPPDATA: root }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout!.on('data', (chunk) => { stdout += String(chunk); });
    child.stderr!.on('data', (chunk) => { stderr += String(chunk); });
    const deadline = Date.now() + 10_000;
    while (!stdout.includes('"state":"ONLINE_IDLE"') && Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(stderr || stdout);
      await sleep(100);
    }
    assert.match(stdout, /"state":"ONLINE_IDLE"/);

    const prepared = new WorkerJobDispatch(context).prepare({
      projectId, taskId: 'task', runId: claim.runId, nodeId: 'node',
      executable: process.execPath, args: ['src/run.js'], allowedPaths: ['out.txt'],
      timeoutMs: 30_000, network: 'deny', budgetCents: 0, bossId: 'boss', sessionId: 'boss-session',
    });
    const signature = crypto.sign(null, Buffer.from(prepared.approvalCanonical), keys.privateKey).toString('base64');
    new WorkerJobDispatch(context).dispatch({ grant: prepared.grant, grantHash: prepared.grantHash, approvalPayload: prepared.approvalPayload, files: prepared.files, signature });

    const resultDeadline = Date.now() + 15_000;
    let status: any = null;
    while (Date.now() < resultDeadline) {
      status = context.workerTasks.status(claim.runId);
      if (status.result) break;
      await sleep(200);
    }
    assert.ok(status?.result, 'node did not return a result');
    assert.equal(status.result.exitCode, 0);
    assert.equal(status.progress?.stage, 'FINISHED');
    let artifact: any = null;
    const artifactDeadline = Date.now() + 5000;
    while (Date.now() < artifactDeadline) {
      try { artifact = context.workerTasks.readArtifact(claim.runId); break; } catch { await sleep(100); }
    }
    assert.ok(artifact && artifact.size > 16384, 'large artifact must reach the controller');
    const identity = context.db.prepare('SELECT node_pid,process_start_file_time FROM execution_nodes WHERE id=?').get('node') as any;
    assert.ok(Number(identity.node_pid) > 0 && identity.process_start_file_time);
    assert.throws(() => context.executionNodes.heartbeat('node', fingerprint, 999999, 'different-start-time'), /EXECUTION_NODE_PROCESS_IDENTITY_CHANGED/);
    const logDeadline = Date.now() + 3000;
    while (!stdout.includes('TASK_JOB_RESULT_RECEIVED') && Date.now() < logDeadline) await sleep(100);
    assert.match(stdout, /TASK_JOB_RESULT_RECEIVED/);
  } finally {
    child?.kill();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await new Promise<void>((resolve) => control.close(() => resolve()));
    context.db.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
