import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson } from '../src/core/multi3/db';
import { createWorkerControlServer } from '../src/core/multi3/worker-control-server';
import { nodeProcessStart } from '../src/worker/process-lock';
import { WorkerControlClient } from '../src/worker/control-client';

function sourceHead(): string {
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim(); }
  catch { return crypto.createHash('sha256').update('source-archive').digest('hex').slice(0, 40); }
}

test('standalone node process authenticates, prevents duplicate startup and exits after revocation', {timeout:30000}, async () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'m3-live-node-'));
  const context=createMulti3Context(path.join(root,'db.sqlite'));
  const certFile=path.resolve('tests/fixtures/executor-tls/cert.pem');
  const keyFile=path.resolve('tests/fixtures/executor-tls/key.pem');
  const cert=fs.readFileSync(certFile,'utf8');
  const key=fs.readFileSync(keyFile,'utf8');
  const fingerprint=new crypto.X509Certificate(cert).fingerprint256;
  const control=createWorkerControlServer(context,{cert,key,ca:cert});
  await new Promise<void>(resolve=>control.listen(0,'127.0.0.1',resolve));
  const children: ReturnType<typeof launch>[]=[];
  function launch(configurationFile: string, observe=false) {
    const process=spawn(global.process.execPath,[path.resolve(observe?'dist/src/worker/observed-agent.js':'dist/src/worker/node-agent.js'),configurationFile],{
      env:{...global.process.env,LOCALAPPDATA:root},windowsHide:true,stdio:['ignore','pipe','pipe'],
    });
    let stdout='',stderr='';
    process.stdout.on('data',chunk=>{stdout+=chunk;});
    process.stderr.on('data',chunk=>{stderr+=chunk;});
    const closed=new Promise<number|null>((resolve,reject)=>{
      process.once('error',reject);process.once('close',resolve);
    });
    return {process,closed,output:()=>({stdout,stderr})};
  }
  try {
    const keys=crypto.generateKeyPairSync('ed25519');
    context.plans.createBoss('boss',keys.publicKey.export({type:'spki',format:'pem'}).toString());
    context.plans.createSession('session','boss',Date.now()+60000);
    const packageBytes=JSON.stringify({fixture:true,scope:'Local mechanism only; not a VM or real AI acceptance',
      sourceHead:sourceHead()});
    fs.writeFileSync(path.join(root,'package-manifest.json'),packageBytes);
    const workerPackageSha256=crypto.createHash('sha256').update(packageBytes).digest('hex');
    const hash=context.executionNodes.register({id:'node',endpoint:'https://node.invalid',
      certificateFingerprint:fingerprint,isolationEvidenceSha256:'a'.repeat(64),capabilities:['heartbeat'],workerPackageSha256});
    const approval={approvalId:'enable',bossId:'boss',sessionId:'session',targetType:'EXECUTION_NODE',
      targetId:'node',targetHash:hash,purpose:'ENABLE_ISOLATED_EXECUTION',decision:'APPROVED' as const,
      nonce:crypto.randomUUID(),issuedAt:Date.now(),expiresAt:Date.now()+60000};
    context.approvals.create({...approval,signature:crypto.sign(null,Buffer.from(canonicalJson(approval)),keys.privateKey).toString('base64')});
    context.executionNodes.approve('node','enable');
    const configurationFile=path.join(root,'node.json');
    fs.writeFileSync(configurationFile,JSON.stringify({nodeId:'node',
      controllerUrl:'https://localhost:'+(control.address() as import('node:net').AddressInfo).port,
      controllerFingerprint:fingerprint,certificateFile:certFile,privateKeyFile:keyFile,caFile:certFile}));
    const active=launch(configurationFile);
    children.push(active);
    const deadline=Date.now()+15000;
    while(!active.output().stdout.includes('"state":"ONLINE_IDLE"') && Date.now()<deadline) {
      if(active.process.exitCode!==null) throw new Error(active.output().stderr);
      await sleep(50);
    }
    assert.match(active.output().stdout,/"state":"ONLINE_IDLE"/);
    assert.match(active.output().stdout,/"taskExecutionEnabled":false/);
    const duplicate=launch(configurationFile);
    children.push(duplicate);
    assert.equal(await duplicate.closed,1);
    assert.match(duplicate.output().stderr,/EEXIST/);
    const nodeRoot=path.join(root,'MultiWorker-Node/node');
    fs.writeFileSync(path.join(nodeRoot,'user-sentinel.txt'),'preserve this file');
    const originalOwner=JSON.parse(fs.readFileSync(path.join(nodeRoot,'node.lock'),'utf8'));
    assert.equal(originalOwner.pid,active.process.pid);
    assert.match(originalOwner.startFileTime,/^\d+$/);
    active.process.kill();
    await active.closed;
    assert.equal(fs.existsSync(path.join(nodeRoot,'node.lock')),true,'an abnormal exit retains the owner record');
    const restarted=launch(configurationFile);children.push(restarted);
    const restartDeadline=Date.now()+10000;
    while(!restarted.output().stdout.includes('"state":"ONLINE_IDLE"') && Date.now()<restartDeadline) {
      if(restarted.process.exitCode!==null) throw new Error(restarted.output().stderr);
      await sleep(50);
    }
    assert.match(restarted.output().stdout,/"state":"PREVIOUS_OWNER_EXIT_CONFIRMED"/);
    assert.match(restarted.output().stdout,/"state":"ONLINE_IDLE"/);
    assert.equal(fs.readFileSync(path.join(nodeRoot,'user-sentinel.txt'),'utf8'),'preserve this file');
    assert.equal(fs.readdirSync(nodeRoot).filter(name=>name.endsWith('.preserved')).length,1);
    context.executionNodes.revoke('node');
    assert.equal(await restarted.closed,1);
    assert.match(restarted.output().stdout,/"state":"AUTHORIZATION_DENIED"/);
    assert.equal(fs.existsSync(path.join(root,'MultiWorker-Node/node/node.lock')),false);
    const observed=launch(configurationFile,true);children.push(observed);
    assert.equal(await observed.closed,1);
    const receipts=fs.readdirSync(path.join(root,'node-process-receipts'));
    assert.equal(receipts.length,1);
    const receiptRoot=path.join(root,'node-process-receipts',receipts[0]);
    const receipt=JSON.parse(fs.readFileSync(path.join(receiptRoot,'closed.json'),'utf8'));
    assert.equal(receipt.processCloseObserved,true);
    assert.equal(receipt.nodeExitVerified,true);
    assert.equal(receipt.jobClosedAndEmpty,true);
    assert.equal(receipt.authorizationDenialObserved,true);
    assert.equal(receipt.exitCode,1);
    assert.equal(nodeProcessStart(receipt.nodePid),null);
    assert.equal(receipt.stdoutSha256,crypto.createHash('sha256').update(fs.readFileSync(path.join(receiptRoot,'stdout.jsonl'))).digest('hex'));
    const client=new WorkerControlClient({endpoint:'https://localhost:'+(control.address() as import('node:net').AddressInfo).port,
      certificateFingerprint:fingerprint,cert,key,ca:cert});
    await assert.rejects(client.reportExit('node',{...receipt,nodeExitVerified:false}),/EVIDENCE_INVALID/);
    await assert.rejects(client.reportExit('unknown',receipt),/IDENTITY_DENIED/);
    assert.equal(context.db.prepare('SELECT COUNT(*) AS n FROM worker_node_exit_receipts').get().n,0);
    await client.reportExit('node',receipt);
    await assert.rejects(client.reportExit('node',receipt),/RECEIPT_REPLAY/);
    await assert.rejects(client.reportExit('node',{...receipt,receiptId:crypto.randomUUID()}),/RECEIPT_REPLAY/);
    await assert.rejects(client.heartbeat('node'),/AUTHENTICATION_DENIED/);
    assert.equal(context.db.prepare("SELECT status FROM execution_nodes WHERE id='node'").get().status,'REVOKED');
    assert.equal(context.db.prepare('SELECT COUNT(*) AS n FROM worker_node_exit_receipts').get().n,1);
    assert.equal(context.audit.verify().ok,true);
  } finally {
    for(const child of children) {
      if(child.process.exitCode===null) child.process.kill();
      await child.closed.catch(()=>{});
      console.log(JSON.stringify({pid:child.process.pid,...child.output()}));
    }
    await new Promise<void>((resolve,reject)=>control.close(error=>error?reject(error):resolve()));
    context.db.close();
    fs.rmSync(root,{recursive:true});
  }
});
