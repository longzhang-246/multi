import { Multi3Api } from '../src/core/multi3/api';
import { NodeTaskJournal } from '../src/worker/task-journal';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../src/core/multi3/db';
import { WorkerDispatchAuthorization } from '../src/core/multi3/worker-dispatch-authorization';
import { AgentProfileService } from '../src/core/multi3/agent-profiles';
import { ExamService } from '../src/core/multi3/governance';
import { AuthorizedExecution } from '../src/core/isolated-executor';
import https from 'node:https';
import { createWorkerControlServer } from '../src/core/multi3/worker-control-server';
import { WorkerControlClient } from '../src/worker/control-client';
import { receiveWorkerSnapshot } from '../src/worker/snapshot-transfer';
import { WorkerTaskQueue } from '../src/core/multi3/worker-task-queue';
import { receiveApprovedWorkerTask, requestApprovedWorkerStart } from '../src/worker/task-receiver';

test('worker dispatch binds the live run, certificate, signed approval and one-time budget reservation', async () => {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'m3-worker-auth-'));
  const ctx=createMulti3Context(path.join(folder,'db.sqlite'));
  try {
    const keys=crypto.generateKeyPairSync('ed25519');
    ctx.plans.createBoss('boss', keys.publicKey.export({type:'spki',format:'pem'}).toString());
    ctx.plans.createSession('session','boss',Date.now()+600000);
    function approval(id:string,type:string,target:string,hash:string,purpose:string) {
      const payload={approvalId:id,bossId:'boss',sessionId:'session',targetType:type,targetId:target,
        targetHash:hash,purpose,decision:'APPROVED' as const,nonce:crypto.randomUUID(),
        issuedAt:Date.now(),expiresAt:Date.now()+600000};
      ctx.approvals.create({...payload,signature:crypto.sign(null,Buffer.from(canonicalJson(payload)),keys.privateKey).toString('base64')});
    }
    const cert=fs.readFileSync(path.resolve('tests/fixtures/executor-tls/cert.pem'),'utf8');
    const key=fs.readFileSync(path.resolve('tests/fixtures/executor-tls/key.pem'),'utf8');
    const fingerprint=new crypto.X509Certificate(cert).fingerprint256;
    const hash=ctx.executionNodes.register({id:'node',endpoint:'https://node.invalid/execute',
      certificateFingerprint:fingerprint,isolationEvidenceSha256:'a'.repeat(64),
      capabilities:['heartbeat','execution.windows-vm'],projectId:'project'});
    approval('enable','EXECUTION_NODE','node',hash,'ENABLE_ISOLATED_EXECUTION');
    ctx.executionNodes.approve('node','enable');
    ctx.executionNodes.heartbeat('node',fingerprint);
    ctx.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('project','P',folder,Date.now());
    ctx.db.prepare("INSERT INTO agents VALUES ('agent','A','developer','PENDING','[]')").run();
    ctx.db.prepare("INSERT INTO project_agents VALUES ('project','agent')").run();
    const exam=new ExamService(ctx.db,ctx.audit).record('agent','developer',ExamService.PASS_ANSWERS,
      {provider:'scripted',model:'fixture',modelVersion:'1'});
    new AgentProfileService(ctx.db,ctx.audit).save({agentId:'agent',credentialId:exam.credentialId!});
    ctx.db.prepare("INSERT INTO requirements VALUES ('requirement','project','goal',?)").run(Date.now());
    const snapshot={projectId:'project',requirementVersionId:'rv',goal:'goal',
      tasks:[{taskKey:'T',title:'Task',ownerAgentId:'agent',dependsOn:[],acceptance:['tested'],outputArtifacts:['out.txt']}],
      expectedArtifacts:[{path:'out.txt',required:true}]};
    ctx.db.prepare("INSERT INTO requirement_versions VALUES ('rv','requirement',1,?,?,'FROZEN',?)")
      .run(sha256(canonicalJson(snapshot)),canonicalJson(snapshot),Date.now());
    const plan=ctx.plans.propose('plan',snapshot);
    approval('plan-approval','PLAN',plan.planVersionId,plan.contentHash,'PLAN_APPROVAL');
    ctx.plans.approve(plan.planVersionId,'plan-approval');
    ctx.plans.activate(plan.planVersionId);
    ctx.scheduler.refreshReady(plan.planVersionId);
    const taskId=ctx.db.prepare('SELECT id FROM plan_tasks WHERE plan_version_id=?').get(plan.planVersionId).id;
    const claimed=ctx.scheduler.claim(taskId,'node','worker-fixture',600000);
    const content=Buffer.from('Real project copy \u4e2d\u6587\n'.repeat(1500));
    const files=[{path:'src/main.txt',size:content.length,sha256:sha256(content),base64:content.toString('base64')}];
    const snapshotHash=sha256(canonicalJson(files.map(({path,size,sha256})=>({path,size,sha256}))));
    const grant:AuthorizedExecution={projectId:'project',taskId,runId:claimed.runId,agentId:'agent',
      planVersion:plan.planVersionId,approvalId:'execute',nodeId:'node',fencingToken:String(claimed.fencingToken),
      snapshotSha256:snapshotHash,allowedPaths:['src/**'],network:'deny',budgetCents:0,timeoutMs:1000,
      executable:'node',args:['--test']};
    const service=new WorkerDispatchAuthorization(ctx);
    const heartbeatHash=ctx.executionNodes.register({id:'heartbeat-only',endpoint:'https://heartbeat.invalid',
      certificateFingerprint:fingerprint,isolationEvidenceSha256:'a'.repeat(64),capabilities:['heartbeat']});
    approval('heartbeat-enable','EXECUTION_NODE','heartbeat-only',heartbeatHash,'ENABLE_ISOLATED_EXECUTION');
    ctx.executionNodes.approve('heartbeat-only','heartbeat-enable');
    ctx.executionNodes.heartbeat('heartbeat-only',fingerprint);
    assert.throws(()=>service.authorize({...grant,nodeId:'heartbeat-only'},fingerprint),/EXECUTION_CAPABILITY_REQUIRED/);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_dispatch_authorizations').get().n,0);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM budget_reservations').get().n,0);
    assert.throws(()=>service.authorize(grant,'wrong'),/IDENTITY_MISMATCH/);
    assert.throws(()=>service.authorize({...grant,projectId:'other'},fingerprint),/NODE_PROJECT_MISMATCH/);
    assert.throws(()=>service.authorize(grant,fingerprint),/APPROVAL_NOT_FOUND/);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM budget_reservations').get().n,0);
    approval('execute','WORKER_RUN',grant.runId,sha256(canonicalJson(grant)),'EXECUTE_ISOLATED_TASK');
    assert.throws(()=>ctx.workerTasks.enqueue(grant,[{...files[0],base64:'AAAA'}]),/HASH_MISMATCH/);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_task_queue').get().n,0);
    ctx.workerTasks.enqueue(grant,files);
    assert.throws(()=>ctx.workerTasks.enqueue(grant,files),/UNIQUE/);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM budget_reservations').get().n,0);
    assert.throws(()=>service.authorize({...grant,args:['--eval','unsafe']},fingerprint),/BINDING_MISMATCH/);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM budget_reservations').get().n,0);
    const control=createWorkerControlServer(ctx,{cert,key,ca:cert});
    await new Promise<void>(resolve=>control.listen(0,'127.0.0.1',resolve));
    async function rpc(route:string,body:unknown,includeCertificate=true):Promise<{status:number;body:any}> {
      const port=(control.address() as import('node:net').AddressInfo).port;
      return new Promise((resolve,reject)=>{
        const req=https.request({hostname:'localhost',port,path:route,method:'POST',ca:cert,
          ...(includeCertificate?{cert,key}:{}),agent:false},res=>{
          let data='';res.on('data',chunk=>{data+=chunk;});
          res.on('end',()=>resolve({status:res.statusCode!,body:JSON.parse(data)}));
          res.on('error',reject);
        });
        req.on('error',reject);req.end(JSON.stringify(body));
      });
    }
    try {
      const client = new WorkerControlClient({
        endpoint:'https://localhost:'+(control.address() as import('node:net').AddressInfo).port,
        certificateFingerprint:fingerprint,cert,key,ca:cert,
      });
      await client.heartbeat('node');
      const offer=await client.claim('node');
      assert.ok(offer);
      assert.equal(offer.grantHash,sha256(canonicalJson(grant)));
      assert.ok(offer.totalChunks>1);
      assert.deepEqual(await client.claim('node'),offer,'lost response must redeliver the same immutable task, not consume another approval');
      const resumed=new WorkerTaskQueue(ctx);
      assert.deepEqual(resumed.claim('node',fingerprint),offer,'queue survives service reconstruction');
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM budget_reservations').get().n,1);
      assert.throws(()=>resumed.chunk('node',grant.runId,-1,fingerprint),/INDEX_INVALID/);
      assert.throws(()=>resumed.chunk('heartbeat-only',grant.runId,0,fingerprint),/CAPABILITY_REQUIRED/);
      assert.throws(()=>resumed.chunk('node',grant.runId,0,'wrong'),/IDENTITY_MISMATCH/);
      ctx.db.prepare('UPDATE task_leases SET fencing_token=fencing_token+1 WHERE task_id=?').run(taskId);
      await assert.rejects(client.receiveSnapshot(offer),/RUN_BINDING_INVALID/);
      ctx.db.prepare('UPDATE task_leases SET fencing_token=fencing_token-1 WHERE task_id=?').run(taskId);
      ctx.db.prepare("UPDATE task_leases SET owner='other-node' WHERE task_id=?").run(taskId);
      await assert.rejects(client.receiveSnapshot(offer),/RUN_BINDING_INVALID/);
      ctx.db.prepare("UPDATE task_leases SET owner='node' WHERE task_id=?").run(taskId);
      const payload=ctx.db.prepare('SELECT payload FROM worker_task_queue WHERE run_id=?').get(grant.runId).payload;
      const tampered=Buffer.from(payload);tampered[0]^=1;
      ctx.db.prepare('UPDATE worker_task_queue SET payload=? WHERE run_id=?').run(tampered,grant.runId);
      await assert.rejects(client.receiveSnapshot(offer),/TRANSFER_HASH_MISMATCH/);
      ctx.db.prepare('UPDATE worker_task_queue SET payload=? WHERE run_id=?').run(payload,grant.runId);
      const transferred=await client.receiveSnapshot(offer);
      assert.deepEqual(transferred,files);
      const receive=path.join(folder,'receive');fs.mkdirSync(receive);
      const copied=receiveWorkerSnapshot(receive,transferred,grant.snapshotSha256);
      assert.deepEqual(fs.readFileSync(path.join(copied.directory,'src/main.txt')),content);
      assert.equal(fs.existsSync(path.join(folder,'src/main.txt')),false,'the source directory is never overwritten');
      const tasksRoot=path.join(folder,'node-tasks');fs.mkdirSync(tasksRoot);
      const interruptedRoot=path.join(folder,'interrupted-tasks');fs.mkdirSync(interruptedRoot);
      const interrupted=new NodeTaskJournal(interruptedRoot,offer);
      const copies=path.join(interrupted.directory,'copies');fs.mkdirSync(copies);
      const savedCopy=receiveWorkerSnapshot(copies,transferred,grant.snapshotSha256);
      fs.mkdirSync(path.join(savedCopy.directory,'.git'));
      await assert.rejects(receiveApprovedWorkerTask(client,offer,interruptedRoot),/PARTIAL_COPY_REQUIRES_REVIEW/);
      assert.equal(fs.existsSync(path.join(savedCopy.directory,'.git')),true);
      fs.rmdirSync(path.join(savedCopy.directory,'.git'));
      const partialFile=path.join(savedCopy.directory,'src/main.txt');
      fs.writeFileSync(partialFile,'incomplete');
      await assert.rejects(receiveApprovedWorkerTask(client,offer,interruptedRoot),/PARTIAL_COPY_REQUIRES_REVIEW/);
      assert.equal(fs.readFileSync(partialFile,'utf8'),'incomplete');
      fs.writeFileSync(partialFile,content);
      const recovered=await receiveApprovedWorkerTask(client,offer,interruptedRoot);
      assert.equal(recovered.reused,true);
      assert.equal(recovered.directory,savedCopy.directory);
      assert.equal(recovered.journal.phase,'RECEIVED');
      const taskCopy=await receiveApprovedWorkerTask(client,offer,tasksRoot);
      assert.equal(taskCopy.reused,false);
      assert.deepEqual(fs.readFileSync(path.join(taskCopy.directory,'src/main.txt')),content);
      const repeatedCopy=await receiveApprovedWorkerTask(client,offer,tasksRoot);
      assert.equal(repeatedCopy.reused,true);
      assert.equal(repeatedCopy.directory,taskCopy.directory);
      fs.writeFileSync(path.join(taskCopy.directory,'unexpected.txt'),'unapproved');
      await assert.rejects(receiveApprovedWorkerTask(client,offer,tasksRoot),/COPY_CHANGED/);
      await assert.rejects(requestApprovedWorkerStart(client,offer,tasksRoot),/COPY_CHANGED/);
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_execution_starts').get().n,0);
      assert.equal(fs.readFileSync(path.join(taskCopy.directory,'unexpected.txt'),'utf8'),'unapproved');
      fs.renameSync(path.join(taskCopy.directory,'unexpected.txt'),path.join(folder,'preserved-unexpected-file.txt'));
      await assert.rejects(client.start(offer,crypto.randomUUID()),/WORKER_SNAPSHOT_RECEIPT_REQUIRED/);
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_execution_starts').get().n,0);
      const start=await requestApprovedWorkerStart(client,offer,tasksRoot);
      assert.deepEqual(ctx.workerTasks.status(grant.runId),{
        runId:grant.runId,dispatchStatus:'DISPATCHED',snapshotReceived:true,startIssued:true,
      });
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_snapshot_receipts').get().n,1);
      assert.match(start.jobObjectId,/^Local\\Multi3Runner-[0-9a-f]{32}$/);
      await assert.rejects(requestApprovedWorkerStart(client,offer,tasksRoot),/REQUIRES_RECOVERY_REVIEW/);
      const result={nodeId:grant.nodeId,runId:grant.runId,attemptId:start.attemptId,
        grantHash:offer.grantHash,exitCode:0,artifactSha256:sha256('test artifact')};
      await assert.rejects(client.reportResult({...result,attemptId:crypto.randomUUID()}),/START_MISMATCH/);
      await assert.rejects(client.reportResult({...result,artifactSha256:'invalid'}),/RESULT_INVALID/);
      const artifact=Buffer.from('test artifact');
      start.journal.recordFinished(result.exitCode,artifact);
      await assert.rejects(start.journal.returnFinished({
        reportResult:async()=>{throw new Error('fixture connection lost');},
      } as unknown as WorkerControlClient),/connection lost/);
      const restarted=new NodeTaskJournal(tasksRoot,offer);
      assert.equal(restarted.phase,'FINISHED');
      await assert.rejects(restarted.returnFinished({
        reportResult:client.reportResult.bind(client),
        uploadArtifact:async()=>{throw new Error('fixture artifact connection lost');},
      } as unknown as WorkerControlClient),/artifact connection lost/);
      assert.equal(restarted.phase,'FINISHED');
      assert.deepEqual(await client.claim(grant.nodeId),offer,'pending artifact must remain recoverable');
      const finalAttempt=new NodeTaskJournal(tasksRoot,offer);
      const receipt=await finalAttempt.returnFinished(client);
      assert.equal(finalAttempt.phase,'RETURNED');
      assert.equal(await client.claim(grant.nodeId),null,'confirmed delivery must leave the claim queue');
      assert.deepEqual(ctx.workerTasks.status(grant.runId).result,{
        exitCode:0,artifactSha256:result.artifactSha256,receiptSha256:receipt,
      });
      assert.equal(await client.reportResult(result),receipt);
      await assert.rejects(client.uploadArtifact({...result,attemptId:crypto.randomUUID()},artifact),/ARTIFACT_RESULT_MISMATCH/);
      await assert.rejects(client.uploadArtifact(result,Buffer.from('wrong')),/ARTIFACT_HASH_MISMATCH/);
      await client.uploadArtifact(result,artifact);
      await client.uploadArtifact(result,artifact);
      assert.deepEqual(ctx.workerTasks.readArtifact(grant.runId),{
        sha256:result.artifactSha256,size:artifact.length,base64:artifact.toString('base64'),
      });
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_execution_artifacts').get().n,1);
      const artifactApi=new Multi3Api(ctx);
      const getArtifact={method:'GET',pathname:'/api/v3/worker-tasks/'+grant.runId+'/artifact'};
      assert.equal(artifactApi.handle(getArtifact).status,403);
      assert.equal(artifactApi.handle({...getArtifact,actor:{type:'AI',id:grant.agentId,role:'AGENT'}}).status,403);
      assert.deepEqual(artifactApi.handle({...getArtifact,actor:{type:'BOSS',id:'boss',role:'BOSS'}}),
        {status:200,body:ctx.workerTasks.readArtifact(grant.runId)});
      await assert.rejects(client.reportResult({...result,exitCode:1}),/RESULT_CONFLICT/);
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_execution_results').get().n,1);
      assert.equal(ctx.db.prepare('SELECT status FROM task_runs WHERE id=?').get(grant.runId).status,'RUNNING');
      await assert.rejects(client.start(offer,start.attemptId),/ALREADY_STARTED/);
      await assert.rejects(client.start(offer,crypto.randomUUID()),/ALREADY_STARTED/);
      assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_execution_starts').get().n,1);
      assert.throws(()=>service.authorize(grant,fingerprint),/ALREADY_AUTHORIZED/);
      assert.equal((await rpc('/heartbeat',{nodeId:'node'})).status,200);
      assert.equal((await rpc('/heartbeat',{nodeId:'unknown',certificateFingerprint:fingerprint})).status,403);
      await assert.rejects(rpc('/heartbeat',{nodeId:'node'},false));
      const repeated=await rpc('/authorize',{grant});
      assert.equal(repeated.status,403);
      assert.match(repeated.body.error,/ALREADY_AUTHORIZED/);
      await assert.rejects(client.authorize(grant),/ALREADY_AUTHORIZED/);
      ctx.workerTasks.cancel(grant.runId);
      const reservationAfterStart=ctx.db.prepare(
        'SELECT r.status FROM budget_reservations r JOIN worker_dispatch_authorizations a ON a.reservation_id=r.id WHERE a.run_id=?',
      ).get(grant.runId);
      assert.equal(reservationAfterStart.status,'RESERVED','an issued start still requires cost reconciliation');
      await assert.rejects(client.receiveSnapshot(offer),/TRANSFER_NOT_AUTHORIZED/);
      await assert.rejects(receiveApprovedWorkerTask(client,offer,tasksRoot),/TRANSFER_NOT_AUTHORIZED/);
      assert.equal(await client.claim('node'),null);
      ctx.executionNodes.revoke('node');
      assert.equal((await rpc('/heartbeat',{nodeId:'node'})).status,403);
      await assert.rejects(client.heartbeat('node'),/AUTHENTICATION_DENIED/);
    } finally {
      await new Promise<void>((resolve,reject)=>control.close(error=>error?reject(error):resolve()));
    }
    assert.throws(()=>service.authorize(grant,fingerprint),/UNAVAILABLE/);
    assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM worker_dispatch_authorizations').get().n,1);
  } finally {
    ctx.db.close();
    fs.rmSync(folder,{recursive:true});
  }
});

