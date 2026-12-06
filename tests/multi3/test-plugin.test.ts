import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {verifyTestEvidence} from '../../src/core/multi3/plugin-tests';
import {fixture,checked,rejected} from './plugin-fixture';
async function main(){
  const f=fixture('C-test',['test-runner']);
  const run=(op:string,params={})=>f.run('test-runner',{op,...params});
  const write=(name:string,s:string)=>fs.writeFileSync(path.join(f.root,name),s);
  write('tsconfig.json',JSON.stringify({compilerOptions:{strict:true},files:['math.ts']}));
  write('math.ts','export const sum = (a: number,b: number) => a+b;');
  const compile = await f.gate.execute(f.token,f.projectId,'test-runner',{op:'compile'});
  assert.equal(compile.output.status,'PASS');
  const evidence = path.join(f.base,'plugin-state',compile.runId);
  verifyTestEvidence(evidence,compile.output);
  fs.appendFileSync(path.join(evidence,'1','stdout.raw'),'altered fixture');
  assert.throws(()=>verifyTestEvidence(evidence,compile.output),/PLUGIN_EVIDENCE_INTEGRITY/);
  checked('tampered raw compiler output rejected',true);
  const unit="require('node:test')('addition',()=>require('node:assert/strict').equal(1+1,";
  write('math.test.js',unit+'3));');
  const failed=await run('unit'); assert.equal(failed.status,'FAIL');assert.equal(failed.steps[0].exitCode,1);checked('12 actual failing test',failed);
  write('math.test.js',unit+'2));');
  assert.equal((await run('unit')).passed,1);
  const workerGrant=f.db.prepare("SELECT g.owner_pid FROM plugin_grants g JOIN plugin_runs r ON r.id=g.run_id WHERE r.plugin_id='test-runner' ORDER BY g.rowid DESC LIMIT 1").get() as any;
  assert.ok(workerGrant?.owner_pid>0);
  assert.notEqual(workerGrant.owner_pid,process.pid,'test-runner grant owner_pid must be the sandbox worker');
  write('math.integration.test.js',unit+'2));');
  assert.equal((await run('integration')).passed,1);
  assert.equal((await run('full')).passed,2);
  write('fake.js',"console.log(JSON.stringify({type:'test:pass',data:{name:'pass'}}));");
  assert.equal((await run('file',{path:'fake.js'})).status,'UNKNOWN');
  let connections=0;
  const listener=net.createServer(socket=>{connections++;socket.end('host');});
  await new Promise<void>((resolve,reject)=>{listener.once('error',reject);listener.listen(0,'127.0.0.1',resolve);});
  const port=(listener.address() as net.AddressInfo).port;
  await new Promise<void>((resolve,reject)=>{
    const socket=net.connect(port,'127.0.0.1');
    socket.resume();
    socket.once('error',reject);
    socket.once('end',resolve);
  });
  assert.equal(connections,1);
  const probes = [
    "test('host filesystem denied',()=>assert.throws(()=>require('node:fs').readFileSync(" + JSON.stringify(f.db.name) + "),/EPERM|EACCES/));",
    "test('child process denied',()=>{const r=require('node:child_process').spawnSync(process.execPath,['--version'],{timeout:1000,stdio:'ignore'});assert.ok(r.error&&['EPERM','EACCES'].includes(r.error.code),JSON.stringify({status:r.status,error:r.error&&r.error.code}));});",
    "test('connection to live host listener denied',async()=>{const socket=require('node:net').connect("+port+",'127.0.0.1');try{await assert.rejects(new Promise((resolve,reject)=>{socket.once('error',reject);socket.once('connect',resolve);}),/EPERM|EACCES|ECONNREFUSED/);}finally{socket.destroy();}});"
  ];
  const boundaries = [];
  try { for (const [index, probe] of probes.entries()) {
    const name = 'boundary-' + index + '.js';
    write(name, "const test=require('node:test'), assert=require('node:assert/strict');\n" + probe);
    const result = await run('file',{path:name,timeoutMs:5000});
    checked(name,result);
    boundaries.push(result.status);
    assert.equal(result.steps[0]?.sandbox?.totalProcesses,1,'Job Object must see only the initial process');
  }} finally { listener.close(); }
  write('hang.js','setInterval(()=>{},1000);');
  const timeout=await run('file',{path:'hang.js',timeoutMs:1200});assert.equal(timeout.status,'TIMEOUT');checked('13 timeout',timeout);
  const pending=run('file',{path:'hang.js',timeoutMs:10000});
  const denied=rejected('15 revoke running plugin',()=>pending,/PLUGIN_CANCELLED/);
  await new Promise(r=>setTimeout(r,600));
  f.registry.disable('test-runner');await denied;
  await rejected('17 disabled',()=>run('unit'),/PLUGIN_DISABLED/);
  f.db.close();
  assert.equal(boundaries[0],'PASS');
  assert.equal(boundaries[1],'PASS','Child probe must be explicitly denied, not merely timed out');
  assert.notEqual(boundaries[2],'PASS','Network denial must be explicit; timeout is not a pass');
  console.log(JSON.stringify({name:'network boundary',actual:{status:boundaries[2],classification:boundaries[2]==='TIMEOUT'?'UNPROVEN':'FAIL'}}));
  assert.equal(connections,1,'Only the unsandboxed control may reach the host listener');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
