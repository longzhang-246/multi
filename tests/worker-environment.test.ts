import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync, execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { createMulti3Context } from '../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../src/core/multi3/json-hash';
import { createWorkerControlServer } from '../src/core/multi3/worker-control-server';
import { WorkerControlClient } from '../src/worker/control-client';

test('read-only Windows facts and authenticated reports cannot approve isolation or command execution', async()=>{
  const tool=path.resolve('dist/native/worker-inspection.exe');
  const native=spawnSync(tool,['--inspect'],{encoding:'utf8',windowsHide:true,shell:false,timeout:10000});
  assert.equal(native.status,0,native.stderr);
  const facts=JSON.parse(native.stdout);
  assert.equal(facts.schemaVersion,1);
  const actual=JSON.parse(execFileSync(path.join(process.env.SystemRoot!,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile','-Command','Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model | ConvertTo-Json -Compress'],
    {encoding:'utf8',windowsHide:true,shell:false,timeout:10000}));
  assert.equal(facts.machine.manufacturer,actual.Manufacturer);
  assert.equal(facts.machine.model,actual.Model);
  assert.equal(facts.machine.isHyperVGuest,actual.Manufacturer==='Microsoft Corporation'&&actual.Model==='Virtual Machine');
  const guarded=spawnSync(tool,['--require-execution-identity'],{encoding:'utf8',windowsHide:true,shell:false,timeout:10000});
  assert.equal(guarded.status,facts.executionIdentity.standardGuestIdentityEligible?0:126);
  assert.match(facts.executionAuthorization,/NOT_GRANTED/);
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'m3-env-facts-'));
  const context=createMulti3Context(path.join(root,'db.sqlite'));
  const cert=fs.readFileSync(path.resolve('tests/fixtures/executor-tls/cert.pem'),'utf8');
  const key=fs.readFileSync(path.resolve('tests/fixtures/executor-tls/key.pem'),'utf8');
  const fingerprint=new crypto.X509Certificate(cert).fingerprint256;
  const server=createWorkerControlServer(context,{cert,key,ca:cert});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const keys=crypto.generateKeyPairSync('ed25519');
    context.plans.createBoss('b',keys.publicKey.export({type:'spki',format:'pem'}).toString());
    context.plans.createSession('s','b',Date.now()+600000);
    const sourceHead=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',windowsHide:true}).trim();
    const toolHash=sha256(fs.readFileSync(tool));
    const packageBytes=Buffer.from(canonicalJson({fixture:true,sourceHead,inspectionToolSha256:toolHash,
      scope:'Local transport mechanism only; not a VM isolation or real AI acceptance'}));
    fs.writeFileSync(path.join(root,'fixture-manifest.json'),packageBytes);
    const hash=context.executionNodes.register({id:'inspect',endpoint:'https://inspect.invalid',certificateFingerprint:fingerprint,
      isolationEvidenceSha256:sha256('UNPROVEN'),capabilities:['heartbeat','environment.inspect'],
      workerPackageSha256:sha256(packageBytes),inspectionToolSha256:toolHash});
    const approval={approvalId:'enable',bossId:'b',sessionId:'s',targetType:'EXECUTION_NODE',targetId:'inspect',
      targetHash:hash,purpose:'ENABLE_ISOLATED_EXECUTION',decision:'APPROVED' as const,nonce:crypto.randomUUID(),
      issuedAt:Date.now(),expiresAt:Date.now()+600000};
    context.approvals.create({...approval,signature:crypto.sign(null,Buffer.from(canonicalJson(approval)),keys.privateKey).toString('base64')});
    context.executionNodes.approve('inspect','enable');
    const client=new WorkerControlClient({endpoint:'https://localhost:'+(server.address() as AddressInfo).port,
      certificateFingerprint:fingerprint,cert,key,ca:cert});
    await client.heartbeat('inspect');
    const report={sourceHead,packageManifestSha256:sha256(packageBytes),inspectionToolSha256:toolHash,
      facts:{...facts,fileIsolation:'PASS',networkIsolation:'PASS',permissions:['execute.anything']}};
    await assert.rejects(client.reportEnvironment('inspect',{...report,inspectionToolSha256:'0'.repeat(64)}),/REPORT_INVALID/);
    await client.reportEnvironment('inspect',report);
    const saved=JSON.parse(context.db.prepare("SELECT report_json FROM worker_environment_reports WHERE node_id='inspect'").get().report_json);
    assert.equal(saved.fileIsolation,'UNPROVEN');assert.equal(saved.networkIsolation,'UNPROVEN');
    assert.equal(saved.executionAuthorization,'NOT_GRANTED');assert.equal(saved.facts.permissions,undefined);
    assert.deepEqual(context.executionNodes.requireOnline('inspect').capabilities,['heartbeat','environment.inspect']);
    await assert.rejects(client.claim('inspect'),/CAPABILITY_REQUIRED/);
    context.executionNodes.revoke('inspect');
    await assert.rejects(client.reportEnvironment('inspect',report),/UNAVAILABLE/);
    assert.equal(context.audit.verify().ok,true);
  } finally {
    await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    context.db.close();fs.rmSync(root,{recursive:true});
  }
});
