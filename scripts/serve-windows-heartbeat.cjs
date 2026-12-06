'use strict';
// Runs the normal Multi service with a fresh development database and a heartbeat-only node.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {createMulti3Context}=require('../dist/src/core/multi3/bootstrap');
const {canonicalJson,sha256}=require('../dist/src/core/multi3/json-hash');
const {startServer}=require('../dist/src/server');
const {createWorkerCopyFixture}=require('./create-worker-copy-fixture.cjs');

async function main() {
  const root=path.resolve(process.argv[2]);
  const deployment=JSON.parse(fs.readFileSync(path.join(root,'deployment.json'),'utf8'));
  const source=path.resolve(__dirname,'..');
  const head=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8',windowsHide:true}).trim();
  if(head!==deployment.sourceHead) throw new Error('DEPLOYMENT_SOURCE_HEAD_CHANGED');
  const codexFixture=deployment.scope==='CODEX_NDJSON_FIXTURE_ONLY; OS isolation UNPROVEN';
  if (codexFixture && !process.argv.includes('--verify-codex-fixture')) throw new Error('CODEX_FIXTURE_MODE_REQUIRED');
  const copyOnly=deployment.scope==='PROJECT_COPY_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN';
  const inspectOnly=deployment.scope==='ENVIRONMENT_INSPECTION_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN';
  if(!codexFixture&&!copyOnly&&!inspectOnly&&deployment.scope!=='HEARTBEAT_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN') throw new Error('DEPLOYMENT_SCOPE_INVALID');
  const lock=path.join(root,'controller.lock');
  const lockFile=fs.openSync(lock,'wx');
  fs.writeFileSync(lockFile,JSON.stringify({pid:process.pid,startedAt:new Date().toISOString(),sourceHead:head}));
  fs.fsyncSync(lockFile);
  const dataDir=path.join(root,'controller-data');
  if(fs.existsSync(dataDir)) throw new Error('CONTROLLER_DATA_ALREADY_EXISTS');
  fs.mkdirSync(dataDir);
  const pki=path.join(root,'private-pki');
  const read=name=>fs.readFileSync(path.join(pki,name),'utf8');
  const cert=read('controller.pem'),key=read('controller.key'),ca=read('ca.pem');
  if(new crypto.X509Certificate(read('node.pem')).fingerprint256!==deployment.nodeFingerprint) throw new Error('NODE_CERTIFICATE_CHANGED');
  const logPath=path.join(root,'controller-events.jsonl');
  const log=(event,detail={})=>{
    const entry={at:new Date().toISOString(),sourceHead:head,event,...detail};
    fs.appendFileSync(logPath,JSON.stringify(entry)+'\n');console.log(JSON.stringify(entry));
  };
  const expiresAt=Date.now()+45*60*1000;
  const context=createMulti3Context(path.join(dataDir,'multi3.db'),path.join(dataDir,'multi3.audit.anchor.json'));
  let copyFixture;
  try {
    // This operator key is delegated only for this requested heartbeat deployment. It grants no task or examination status.
    const keys=crypto.generateKeyPairSync('ed25519');
    context.plans.createBoss('stage9-delegated-heartbeat-operator',keys.publicKey.export({type:'spki',format:'pem'}).toString());
    context.plans.createSession('stage9-deployment-session','stage9-delegated-heartbeat-operator',expiresAt);
    const hash=context.executionNodes.register({id:deployment.nodeId,endpoint:'https://'+deployment.host+':'+deployment.port,
      certificateFingerprint:deployment.nodeFingerprint,capabilities:codexFixture?['heartbeat','execution.windows-vm']:copyOnly?['heartbeat','snapshot.receive']:
        inspectOnly?['heartbeat','environment.inspect']:['heartbeat'],
      ...((copyOnly||codexFixture)?{projectId:deployment.projectId}:{}),
      workerPackageSha256:deployment.manifestSha256,
      ...(inspectOnly?{inspectionToolSha256:deployment.inspectionToolSha256}:{}),
      isolationEvidenceSha256:sha256(deployment.scope)});
    const approval={approvalId:crypto.randomUUID(),bossId:'stage9-delegated-heartbeat-operator',
      sessionId:'stage9-deployment-session',targetType:'EXECUTION_NODE',targetId:deployment.nodeId,
      targetHash:hash,purpose:'ENABLE_ISOLATED_EXECUTION',decision:'APPROVED',nonce:crypto.randomUUID(),
      issuedAt:Date.now(),expiresAt};
    context.approvals.create({...approval,signature:crypto.sign(null,Buffer.from(canonicalJson(approval)),keys.privateKey).toString('base64')});
    context.executionNodes.approve(deployment.nodeId,approval.approvalId);
    if(copyOnly||codexFixture) {
      const approve=(targetType,targetId,targetHash,purpose,approvalId=crypto.randomUUID())=>{
        const signed={approvalId,bossId:'stage9-delegated-heartbeat-operator',sessionId:'stage9-deployment-session',
          targetType,targetId,targetHash,purpose,decision:'APPROVED',nonce:crypto.randomUUID(),issuedAt:Date.now(),expiresAt};
        context.approvals.create({...signed,signature:crypto.sign(null,Buffer.from(canonicalJson(signed)),keys.privateKey).toString('base64')});
        return approvalId;
      };
      copyFixture=createWorkerCopyFixture(context,root,deployment,approve,expiresAt);
    }
    log(codexFixture?'CODEX_FIXTURE_ONLY_ENROLLMENT':copyOnly?'PROJECT_COPY_ONLY_ENROLLMENT':inspectOnly?'ENVIRONMENT_INSPECTION_ONLY_ENROLLMENT':'HEARTBEAT_ENROLLMENT_ONLY',{nodeId:deployment.nodeId,
      capabilities:codexFixture?['heartbeat','execution.windows-vm']:copyOnly?['heartbeat','snapshot.receive']:inspectOnly?['heartbeat','environment.inspect']:['heartbeat'],taskExecutionEnabled:codexFixture,
      isolation:'UNPROVEN',activationBasis:deployment.activationBasis,expiresAt});
  } finally {context.db.close();}
  // This local deployment does not start or configure any Provider or gateway.
  process.env.MDC_WORKBUDDY_GATEWAY='0';
  const adminToken=crypto.randomBytes(32).toString('hex');
  const server=await startServer({baseDir:root,dataDir,port:0,authToken:adminToken,
    dashboardDir:path.join(source,'dashboard'),enableLeadershipGroup:false,
    workerControl:{host:deployment.host,port:deployment.port,tls:{cert,key,ca}}});
  let stopping=false;
  let revokeTimer;
  let revocationScheduled=false;
  let copyEnqueued=false,copyAcknowledged=false;
  const revoke=async()=>{
    const result=await fetch(server.url+'/api/v3/execution-nodes/'+encodeURIComponent(deployment.nodeId)+'/revoke',{
      method:'POST',headers:{authorization:'Bearer '+adminToken,'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});
    if(result.status!==200)throw new Error('NODE_REVOKE_HTTP_'+result.status);
    log('GUEST_NODE_REVOKED_FOR_TEST');
  };
  const stop=async(reason)=>{
    if(stopping)return;stopping=true;
    clearTimeout(timer);
    clearTimeout(revokeTimer);
    log('STOPPING',{reason});
    await server.close();
    fs.closeSync(lockFile);
    // Do not recover or delete any project/task files. This directory contains only deployment data.
    fs.unlinkSync(lock);
    log('STOPPED');
  };
  const timer=setTimeout(()=>stop('DEPLOYMENT_APPROVAL_EXPIRING').catch(error=>{
    log('STOP_FAILED',{error:error.message});process.exitCode=1;
  }),Math.max(1,expiresAt-Date.now()-5000));
  process.once('SIGINT',()=>stop('OPERATOR_STOP').catch(error=>{console.error(error.message);process.exitCode=1;}));
  process.once('SIGTERM',()=>stop('OPERATOR_STOP').catch(error=>{console.error(error.message);process.exitCode=1;}));
  server.workerControl.on('secureConnection',socket=>{
    if(socket.authorized)log('NODE_TLS_AUTHENTICATED',{remoteAddress:socket.remoteAddress,
      fingerprint:socket.getPeerCertificate().fingerprint256});
  });
  server.workerControl.on('request',(request,response)=>{
    response.once('finish',()=>{
      log('NODE_REQUEST',{route:request.url,status:response.statusCode,remoteAddress:request.socket.remoteAddress});
      if(copyFixture&&!copyEnqueued&&request.url==='/heartbeat'&&response.statusCode===200&&request.socket.remoteAddress!==deployment.host) {
        copyEnqueued=true;
        fetch(server.url+'/api/v3/worker-tasks',{method:'POST',headers:{authorization:'Bearer '+adminToken,'content-type':'application/json'},
          body:JSON.stringify({grant:copyFixture.grant,files:copyFixture.files}),signal:AbortSignal.timeout(10000)})
          .then(response=>{if(response.status!==201)throw new Error('COPY_QUEUE_HTTP_'+response.status);log(codexFixture?'CODEX_FIXTURE_TASK_QUEUED':'COPY_ONLY_TASK_QUEUED',{runId:copyFixture.grant.runId});})
          .catch(error=>log('COPY_ONLY_QUEUE_FAILED',{error:error.message}));
      }
      if(copyOnly&&copyFixture&&!copyAcknowledged&&request.url==='/snapshot-received'&&response.statusCode===200) {
        copyAcknowledged=true;
        const originalUnchanged=copyFixture.verifyOriginal();
        log('COPY_ONLY_RECEIPT_RECEIVED',{runId:copyFixture.grant.runId,originalFixtureUnchanged:originalUnchanged,
          scope:'Transport mechanism only; not real AI software development or OS isolation acceptance'});
        if(process.argv.includes('--verify-project-copy'))revoke().catch(error=>log('COPY_ONLY_REVOKE_FAILED',{error:error.message}));
      }
      if(codexFixture && copyFixture && !copyAcknowledged && request.url==='/result-artifact' && response.statusCode===200) {
        copyAcknowledged=true;
        log('CODEX_FIXTURE_ARTIFACT_RECEIVED',{runId:copyFixture.grant.runId,originalFixtureUnchanged:copyFixture.verifyOriginal()});
        revoke().catch(error=>log('CODEX_FIXTURE_REVOKE_FAILED',{error:error.message}));
      }
      if(process.argv.includes('--verify-revocation') && !revocationScheduled && request.url==='/heartbeat' &&
          response.statusCode===200 && request.socket.remoteAddress!==deployment.host) {
        revocationScheduled=true;
        log('GUEST_REVOCATION_TEST_SCHEDULED',{delayMs:10000});
        revokeTimer=setTimeout(async()=>{
          try {
            await revoke();
          }catch(error){log('GUEST_REVOCATION_TEST_FAILED',{error:error.message});}
        },10000);
      }
      if(request.url==='/node-exit'&&response.statusCode===200)log('NODE_EXIT_EVIDENCE_RECEIVED');
      if(request.url==='/node-environment'&&response.statusCode===200) {
        log('NODE_ENVIRONMENT_OBSERVATIONS_RECEIVED',{executionAuthorized:false,isolation:'UNPROVEN'});
        if(process.argv.includes('--verify-environment'))revoke().catch(error=>log('ENVIRONMENT_REVOKE_FAILED',{error:error.message}));
      }
    });
  });
  log('LISTENING',{nodeId:deployment.nodeId,host:deployment.host,port:deployment.port,taskExecutionEnabled:codexFixture,
    mainService:'loopback-only; private authentication token not logged'});
}
if(require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
