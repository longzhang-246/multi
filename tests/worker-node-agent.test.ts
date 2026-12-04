import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson } from '../src/core/multi3/db';
import { createWorkerControlServer } from '../src/core/multi3/worker-control-server';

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
  function launch(configurationFile: string) {
    const process=spawn(global.process.execPath,[path.resolve('dist/src/worker/node-agent.js'),configurationFile],{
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
    const hash=context.executionNodes.register({id:'node',endpoint:'https://node.invalid',
      certificateFingerprint:fingerprint,isolationEvidenceSha256:'a'.repeat(64),capabilities:['heartbeat']});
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
    context.executionNodes.revoke('node');
    assert.equal(await active.closed,1);
    assert.match(active.output().stdout,/"state":"AUTHORIZATION_DENIED"/);
    assert.equal(fs.existsSync(path.join(root,'MultiWorker-Node/node/node.lock')),false);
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
