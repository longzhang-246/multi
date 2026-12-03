import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fixture,checked,rejected} from './plugin-fixture';
async function main(){
  const f=fixture('C-test',['test-runner']);
  const run=(op:string,params={})=>f.run('test-runner',{op,...params});
  const write=(name:string,s:string)=>fs.writeFileSync(path.join(f.root,name),s);
  write('tsconfig.json',JSON.stringify({compilerOptions:{strict:true},files:['math.ts']}));
  write('math.ts','export const sum = (a: number,b: number) => a+b;');
  assert.equal((await run('compile')).status,'PASS');
  const unit="require('node:test')('addition',()=>require('node:assert/strict').equal(1+1,";
  write('math.test.js',unit+'3));');
  const failed=await run('unit'); assert.equal(failed.status,'FAIL');assert.equal(failed.steps[0].exitCode,1);checked('12 actual failing test',failed);
  write('math.test.js',unit+'2));');
  assert.equal((await run('unit')).passed,1);
  write('math.integration.test.js',unit+'2));');
  assert.equal((await run('integration')).passed,1);
  assert.equal((await run('full')).passed,2);
  write('fake.js',"console.log(JSON.stringify({type:'test:pass',data:{name:'pass'}}));");
  assert.equal((await run('file',{path:'fake.js'})).status,'UNKNOWN');
  write('boundary.js', [
    "const test=require('node:test'), assert=require('node:assert/strict');",
    "test('host filesystem denied',()=>assert.throws(()=>require('node:fs').readFileSync(" + JSON.stringify(f.db.name) + "),/EPERM|EACCES/));",
    "test('child process denied',()=>{const child=require('node:child_process').spawn(process.execPath,['--version']);return assert.rejects(new Promise((resolve,reject)=>{child.once('error',reject);child.once('spawn',resolve);}),/EPERM|EACCES|UNKNOWN/);});",
    "test('loopback denied',async()=>{const server=require('node:net').createServer();await assert.rejects(new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);setTimeout(()=>reject(Error('network probe did not finish')),1500).unref();}).finally(()=>server.close()),/EPERM|EACCES/);});",
  ].join('\n'));
  const boundary=await run('file',{path:'boundary.js',timeoutMs:5000}); checked('Windows resource denial',boundary);assert.equal(boundary.passed,3);
  write('hang.js','setInterval(()=>{},1000);');
  const timeout=await run('file',{path:'hang.js',timeoutMs:1200});assert.equal(timeout.status,'TIMEOUT');checked('13 timeout',timeout);
  const pending=run('file',{path:'hang.js',timeoutMs:10000});
  const denied=rejected('15 revoke running plugin',()=>pending,/PLUGIN_CANCELLED/);
  await new Promise(r=>setTimeout(r,600));
  f.registry.disable('test-runner');await denied;
  await rejected('17 disabled',()=>run('unit'),/PLUGIN_DISABLED/);
  f.db.close();
}
main().catch(e=>{console.error(e);process.exitCode=1;});
