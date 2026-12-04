'use strict';
// Runs the normal Multi service with a fresh development database and a heartbeat-only node.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {createMulti3Context}=require('../dist/src/core/multi3/bootstrap');
const {canonicalJson,sha256}=require('../dist/src/core/multi3/json-hash');
const {startServer}=require('../dist/src/server');

async function main() {
  const root=path.resolve(process.argv[2]);
  const deployment=JSON.parse(fs.readFileSync(path.join(root,'deployment.json'),'utf8'));
  const source=path.resolve(__dirname,'..');
  const head=execFileSync('git',['rev-parse','HEAD'],{cwd:source,encoding:'utf8',windowsHide:true}).trim();
  if(head!==deployment.sourceHead) throw new Error('DEPLOYMENT_SOURCE_HEAD_CHANGED');
  if(deployment.scope!=='HEARTBEAT_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN') throw new Error('DEPLOYMENT_SCOPE_INVALID');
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
  try {
    // This operator key is delegated only for this requested heartbeat deployment. It grants no task or examination status.
    const keys=crypto.generateKeyPairSync('ed25519');
    context.plans.createBoss('stage9-delegated-heartbeat-operator',keys.publicKey.export({type:'spki',format:'pem'}).toString());
    context.plans.createSession('stage9-deployment-session','stage9-delegated-heartbeat-operator',expiresAt);
    const hash=context.executionNodes.register({id:deployment.nodeId,endpoint:'https://'+deployment.host+':9443',
      certificateFingerprint:deployment.nodeFingerprint,capabilities:['heartbeat'],
      workerPackageSha256:deployment.manifestSha256,
      isolationEvidenceSha256:sha256(deployment.scope)});
    const approval={approvalId:crypto.randomUUID(),bossId:'stage9-delegated-heartbeat-operator',
      sessionId:'stage9-deployment-session',targetType:'EXECUTION_NODE',targetId:deployment.nodeId,
      targetHash:hash,purpose:'ENABLE_ISOLATED_EXECUTION',decision:'APPROVED',nonce:crypto.randomUUID(),
      issuedAt:Date.now(),expiresAt};
    context.approvals.create({...approval,signature:crypto.sign(null,Buffer.from(canonicalJson(approval)),keys.privateKey).toString('base64')});
    context.executionNodes.approve(deployment.nodeId,approval.approvalId);
    log('HEARTBEAT_ENROLLMENT_ONLY',{nodeId:deployment.nodeId,capabilities:['heartbeat'],taskExecutionEnabled:false,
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
      if(process.argv.includes('--verify-revocation') && !revocationScheduled && request.url==='/heartbeat' &&
          response.statusCode===200 && request.socket.remoteAddress!==deployment.host) {
        revocationScheduled=true;
        log('GUEST_REVOCATION_TEST_SCHEDULED',{delayMs:10000});
        revokeTimer=setTimeout(async()=>{
          try {
            const result=await fetch(server.url+'/api/v3/execution-nodes/'+encodeURIComponent(deployment.nodeId)+'/revoke',{
              method:'POST',headers:{authorization:'Bearer '+adminToken,'content-type':'application/json'},body:'{}',signal:AbortSignal.timeout(10000)});
            if(result.status!==200)throw new Error('NODE_REVOKE_HTTP_'+result.status);
            log('GUEST_NODE_REVOKED_FOR_TEST');
          }catch(error){log('GUEST_REVOCATION_TEST_FAILED',{error:error.message});}
        },10000);
      }
      if(request.url==='/node-exit'&&response.statusCode===200)log('NODE_EXIT_EVIDENCE_RECEIVED');
    });
  });
  log('LISTENING',{nodeId:deployment.nodeId,host:deployment.host,port:deployment.port,taskExecutionEnabled:false,
    mainService:'loopback-only; private authentication token not logged'});
}
if(require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
