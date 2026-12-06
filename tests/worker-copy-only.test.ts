import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';
import { AgentProfileService } from '../src/core/multi3/agent-profiles';
import { ExamService } from '../src/core/multi3/governance';
import { createWorkerControlServer } from '../src/core/multi3/worker-control-server';
import { AuthorizedExecution, MtlsIsolatedExecutor } from '../src/core/isolated-executor';
import { WorkerControlClient } from '../src/worker/control-client';
import { receiveApprovedWorkerTask, requestApprovedWorkerStart } from '../src/worker/task-receiver';
import { Multi3Api } from '../src/core/multi3/api';

test('copy-only node receives an approved binary project copy without acquiring execution permission', async()=>{
  // This is a local mechanism fixture, never a real AI qualification or a Windows isolation acceptance.
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'m3-copy-only-'));
  const context=createMulti3Context(path.join(root,'db.sqlite'));
  const cert=fs.readFileSync(path.resolve('tests/fixtures/executor-tls/cert.pem'),'utf8');
  const key=fs.readFileSync(path.resolve('tests/fixtures/executor-tls/key.pem'),'utf8');
  const fingerprint=new crypto.X509Certificate(cert).fingerprint256;
  const server=createWorkerControlServer(context,{cert,key,ca:cert});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const keys=crypto.generateKeyPairSync('ed25519');
    context.plans.createBoss('boss',keys.publicKey.export({type:'spki',format:'pem'}).toString());
    context.plans.createSession('s','boss',Date.now()+600000);
    function approve(id:string,type:string,target:string,hash:string,purpose:string) {
      const payload={approvalId:id,bossId:'boss',sessionId:'s',targetType:type,targetId:target,targetHash:hash,
        purpose,decision:'APPROVED' as const,nonce:crypto.randomUUID(),issuedAt:Date.now(),expiresAt:Date.now()+600000};
      context.approvals.create({...payload,signature:crypto.sign(null,Buffer.from(canonicalJson(payload)),keys.privateKey).toString('base64')});
    }
    const nodeHash=context.executionNodes.register({id:'copy-node',endpoint:'https://copy.invalid',
      certificateFingerprint:fingerprint,isolationEvidenceSha256:sha256('UNPROVEN: copy-only fixture; no OS isolation claim'),
      capabilities:['heartbeat','snapshot.receive'],projectId:'p'});
    approve('enable','EXECUTION_NODE','copy-node',nodeHash,'ENABLE_ISOLATED_EXECUTION');
    context.executionNodes.approve('copy-node','enable');context.executionNodes.heartbeat('copy-node',fingerprint);
    context.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('p','copy project',root,Date.now());
    context.db.prepare("INSERT INTO agents VALUES ('fixture-agent','local transport fixture','developer','PENDING','[]')").run();
    context.db.prepare("INSERT INTO project_agents VALUES ('p','fixture-agent')").run();
    const exam=new ExamService(context.db,context.audit).record('fixture-agent','developer',ExamService.PASS_ANSWERS,
      {provider:'scripted',model:'local-mechanism-only',modelVersion:'fixture'});
    new AgentProfileService(context.db,context.audit).save({agentId:'fixture-agent',credentialId:exam.credentialId!});
    const planSnapshot={projectId:'p',requirementVersionId:'rv',goal:'copy a fixture; do not execute code',
      tasks:[{taskKey:'COPY',title:'Copy only',ownerAgentId:'fixture-agent',dependsOn:[],acceptance:['hashes match'],outputArtifacts:['src/数据.bin']}],
      expectedArtifacts:[{path:'src/数据.bin',required:true}]};
    context.db.prepare("INSERT INTO requirements VALUES ('r','p','fixture',?)").run(Date.now());
    context.db.prepare("INSERT INTO requirement_versions VALUES ('rv','r',1,?,?,'FROZEN',?)")
      .run(sha256(canonicalJson(planSnapshot)),canonicalJson(planSnapshot),Date.now());
    const proposed=context.plans.propose('plan',planSnapshot);
    approve('plan','PLAN',proposed.planVersionId,proposed.contentHash,'PLAN_APPROVAL');
    context.plans.approve(proposed.planVersionId,'plan');context.plans.activate(proposed.planVersionId);
    context.scheduler.refreshReady(proposed.planVersionId);
    const taskId=context.db.prepare('SELECT id FROM plan_tasks WHERE plan_version_id=?').get(proposed.planVersionId).id;
    const run=context.scheduler.claim(taskId,'copy-node','copy-fixture',600000);
    const original=path.join(root,'original.bin');const bytes=Buffer.from([0,255,1,254]);fs.writeFileSync(original,bytes);
    const files=[{path:'src/数据.bin',size:bytes.length,sha256:sha256(bytes),base64:bytes.toString('base64')}];
    const grant:AuthorizedExecution={operation:'receive-only',projectId:'p',taskId,runId:run.runId,agentId:'fixture-agent',
      planVersion:proposed.planVersionId,approvalId:'copy',nodeId:'copy-node',fencingToken:String(run.fencingToken),
      snapshotSha256:sha256(canonicalJson(files.map(({path,size,sha256})=>({path,size,sha256})))),
      allowedPaths:['src/**'],network:'deny',budgetCents:0,timeoutMs:1000,executable:'',args:[]};
    approve('wrong-purpose','WORKER_RUN',run.runId,sha256(canonicalJson({...grant,approvalId:'wrong-purpose'})),'EXECUTE_ISOLATED_TASK');
    assert.throws(()=>context.workerTasks.enqueue({...grant,approvalId:'wrong-purpose'},files),/BINDING_MISMATCH/);
    approve('copy','WORKER_RUN',run.runId,sha256(canonicalJson(grant)),'RECEIVE_PROJECT_COPY');
    assert.throws(()=>context.workerTasks.enqueue({...grant,executable:'node',args:['-e','throw 1']},files),/COPY_ONLY_COMMAND_DENIED/);
    assert.throws(()=>context.workerTasks.enqueue(grant,[{...files[0],path:'src/CON.txt'}]),/PATH_INVALID/);
    assert.throws(()=>context.workerTasks.enqueue(grant,[{...files[0],path:'src/a'},{...files[0],path:'SRC/b'}]),/CASE_CONFLICT/);
    assert.throws(()=>context.workerTasks.enqueue(grant,[{...files[0],path:'src/a'},{...files[0],path:'src/a/b'}]),/PATH_CONFLICT/);
    const api=new Multi3Api(context);
    assert.equal(api.handle({method:'POST',pathname:'/api/v3/worker-tasks',body:{grant,files},
      actor:{type:'AI',id:'fixture-agent',role:'AGENT'}}).status,403);
    assert.equal(context.db.prepare('SELECT COUNT(*) AS n FROM worker_task_queue').get().n,0);
    assert.equal(api.handle({method:'POST',pathname:'/api/v3/worker-tasks',body:{grant,files},
      actor:{type:'BOSS',id:'boss',role:'BOSS'}}).status,201);
    const boss={type:'BOSS',id:'boss',role:'BOSS'} as const;
    const statusPath='/api/v3/worker-tasks/'+encodeURIComponent(run.runId);
    const readStatus=()=>api.handle({method:'GET',pathname:statusPath,actor:boss});
    assert.equal(api.handle({method:'GET',pathname:statusPath}).status,403);
    assert.deepEqual(readStatus(),{status:200,body:{runId:run.runId,dispatchStatus:'QUEUED',snapshotReceived:false,startIssued:false}});
    const client=new WorkerControlClient({endpoint:'https://localhost:'+(server.address() as AddressInfo).port,
      certificateFingerprint:fingerprint,cert,key,ca:cert});
    const offer=await client.claim('copy-node');assert.ok(offer);
    assert.deepEqual(readStatus().body,{runId:run.runId,dispatchStatus:'DISPATCHED',snapshotReceived:false,startIssued:false});
    const incoming=path.join(root,'incoming');fs.mkdirSync(incoming);
    const received=await receiveApprovedWorkerTask(client,offer,incoming);
    assert.deepEqual(fs.readFileSync(path.join(received.directory,'src/数据.bin')),bytes);
    assert.deepEqual(await client.claim('copy-node'),offer,'an unacknowledged copy is offered again');
    const acknowledgement=await client.acknowledgeSnapshot(offer);
    assert.deepEqual(readStatus().body,{runId:run.runId,dispatchStatus:'DISPATCHED',snapshotReceived:true,startIssued:false});
    assert.equal(await client.acknowledgeSnapshot(offer),acknowledgement);
    assert.equal(await client.claim('copy-node'),null,'an acknowledged copy must not block later work');
    assert.equal(context.db.prepare('SELECT COUNT(*) AS n FROM worker_snapshot_receipts').get().n,1);
    assert.throws(()=>context.workerTasks.acknowledge('copy-node',run.runId,offer.grantHash,'0'.repeat(64),fingerprint),/RECEIPT_MISMATCH/);
    await assert.rejects(requestApprovedWorkerStart(client,offer,incoming),/COPY_ONLY_EXECUTION_DENIED/);
    await assert.rejects(client.start(offer,crypto.randomUUID()),/COPY_ONLY_EXECUTION_DENIED/);
    assert.equal(received.journal.phase,'RECEIVED');
    assert.equal(context.db.prepare('SELECT COUNT(*) AS n FROM worker_execution_starts').get().n,0);
    assert.throws(()=>context.workerDispatch.verifyAuthorized({...grant,operation:'execute',executable:'node'},fingerprint),/CAPABILITY_REQUIRED/);
    const executor=new MtlsIsolatedExecutor({id:'copy-node',endpoint:new URL('https://localhost'),fingerprint256:fingerprint,
      isolationEvidenceSha256:'a'.repeat(64),clientCert:cert,clientKey:key,ca:cert});
    await assert.rejects(executor.execute(grant),/AUTHORIZATION_REQUIRED/);
    assert.deepEqual(fs.readFileSync(original),bytes);
    assert.equal(context.db.prepare('SELECT status FROM task_runs WHERE id=?').get(run.runId).status,'RUNNING','copy receipt must not complete the task');
    const reservationStatus=()=>context.db.prepare(
      'SELECT r.status FROM budget_reservations r JOIN worker_dispatch_authorizations a ON a.reservation_id=r.id WHERE a.run_id=?',
    ).get(run.runId).status;
    assert.equal(reservationStatus(),'RESERVED');
    const cancel={method:'POST',pathname:'/api/v3/worker-tasks/'+encodeURIComponent(run.runId)+'/cancel'};
    assert.equal(api.handle(cancel).status,403);
    assert.equal(api.handle({...cancel,actor:{type:'AI',id:'fixture-agent',role:'AGENT'}}).status,403);
    assert.equal(reservationStatus(),'RESERVED');
    assert.equal(api.handle({...cancel,pathname:'/api/v3/worker-tasks/unknown/cancel',actor:boss}).status,404);
    const cancelled={status:200,body:{runId:run.runId,dispatchStatus:'CANCELLED'}};
    assert.deepEqual(api.handle({...cancel,actor:boss}),cancelled);
    assert.deepEqual(api.handle({...cancel,actor:boss}),cancelled);
    assert.equal(reservationStatus(),'RELEASED');
    assert.deepEqual(readStatus().body,{runId:run.runId,dispatchStatus:'CANCELLED',snapshotReceived:true,startIssued:false});
    await assert.rejects(client.verifyAuthorization(offer.grant),/TRANSFER_NOT_AUTHORIZED/);
    await assert.rejects(client.receiveSnapshot(offer),/TRANSFER_NOT_AUTHORIZED/);
    await assert.rejects(client.acknowledgeSnapshot(offer),/TRANSFER_NOT_AUTHORIZED/);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    context.db.close();fs.rmSync(root,{recursive:true});
  }
});
