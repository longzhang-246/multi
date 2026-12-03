import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { PluginGate } from '../../src/core/multi3/plugin-gate';
import { sha256 } from '../../src/core/multi3/db';
import { fixture,checked,rejected } from './plugin-fixture';

async function contender(){
  const c=createMulti3Context(process.argv[3],path.join(path.dirname(process.argv[3]),'multi3.audit.anchor.json')),gate=new PluginGate(c.db,c.audit);
  process.send!('ready');
  process.once('message',async({token,project,q})=>{
    try {process.send!({pid:process.pid,...await gate.execute(token,project,'file-tool',q)});}
    catch(e){process.send!({pid:process.pid,error:(e as Error).message});}
    finally {c.db.close();process.disconnect();}
  });
}
async function main(){
  const f=fixture('A-files',['file-tool']), file=(q:any)=>f.run('file-tool',q);
  const name='src/中文.txt';
  const created=await file({op:'create',path:name,content:'first'});
  assert.equal(created.after,sha256('first'));
  assert.equal((await file({op:'read',path:name})).content,'first');
  assert.equal((await file({op:'hash',path:name})).sha256,created.after);
  await file({op:'write',path:'sample.txt',expectedSha256:null,content:'another'});
  assert.deepEqual((await file({op:'list'})).files,['sample.txt',name]);
  assert.ok((await file({op:'diff',a:name,b:'sample.txt'})).changed);
  await rejected('06 cross-project',()=>file({op:'read',path:'../outside'}),/PATH/);
  const other=f.gate.createWorkspace('other');
  await rejected('06 foreign project token',()=>f.gate.execute(f.token,other.projectId,'file-tool',{op:'list'}),/IDENTITY_DENIED/);
  const second=f.member('dev2');f.qualify(second,'file-tool');
  const workers=[0,1].map(()=>fork(__filename,['child',f.db.name],{stdio:['ignore','inherit','inherit','ipc']}));
  const ready=workers.map(w=>new Promise<void>((res,rej)=>{w.once('message',()=>res());w.once('error',rej);w.once('exit',code=>{if(code)rej(Error('child exit '+code));});}));
  await Promise.all(ready);
  const results=await Promise.all(workers.map((w,i)=>new Promise<any>((res,rej)=>{
    w.once('message',res);w.once('error',rej);w.send({token:[f.token,second][i],project:f.projectId,q:{op:'modify',path:name,expectedSha256:created.after,content:'winner'+i}});
  })));
  assert.equal(new Set(results.map(r=>r.pid)).size,2);
  assert.equal(results.filter(r=>r.output).length,1);
  assert.match(results.find(r=>r.error).error,/CONFLICT/);checked('10 two OS processes',results);
  const hash=sha256(fs.readFileSync(path.join(f.root,name)));
  const del={op:'delete',path:name,expectedSha256:hash};
  await rejected('09 no deletion approval',()=>file({...del,approvalId:'missing'}),/APPROVAL/);
  await rejected('09 different approved file',()=>file({...del,approvalId:f.deletion('sample.txt',hash)}),/BINDING_MISMATCH/);
  const approval=f.deletion(name,hash);
  assert.ok((await file({...del,approvalId:approval})).deleted);assert.ok(!fs.existsSync(path.join(f.root,name)));
  await file({op:'create',path:name,content:results[0].output?'winner0':'winner1'});
  await rejected('09 consumed deletion approval',()=>file({...del,approvalId:approval}),/APPROVAL_CONSUMED/);
  checked('A file hashes',{created:created.after,after:hash});f.db.close();
}
(process.argv[2]==='child'?contender():main()).catch(e=>{console.error(e);process.exitCode=1;});
