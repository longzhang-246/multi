import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fixture,checked,rejected } from './plugin-fixture';
async function main(){
  const f=fixture('B-git',['file-tool','git-tool']), git=(q:any)=>f.run('git-tool',q);
  const file=(q:any)=>f.run('file-tool',q);
  const first=await file({op:'create',path:'sum.js',content:'exports.sum=(a,b)=>a-b;\n'});
  assert.match((await git({op:'status'})).output,/sum.js/);
  await git({op:'add',files:['sum.js']});
  const initial=await git({op:'commit',message:'Initial calculator'});
  const branch=await git({op:'branch-create',name:'feature/math'});assert.equal(branch.commitSha,initial.commitSha);
  assert.match((await git({op:'branch-list'})).output,/feature\/math/);
  await file({op:'modify',path:'sum.js',expectedSha256:first.after,content:'exports.sum=(a,b)=>a+b;\n'});
  assert.match((await git({op:'diff'})).output,/a\+b/);
  await git({op:'add',files:['sum.js']});assert.match((await git({op:'diff',staged:true})).output,/a\+b/);
  const result=await git({op:'commit',message:'Correct addition'});
  assert.notEqual(result.commitSha,initial.commitSha);assert.match((await git({op:'log'})).output,/Correct addition/);
  assert.equal((await git({op:'conflicts'})).conflict,false);
  await rejected('11 push',()=>git({op:'push'}),/OPERATION_DENIED/);
  await rejected('11 merge main',()=>git({op:'merge',name:'main'}),/OPERATION_DENIED/);
  await rejected('11 repo override',()=>git({op:'status',root:f.base}),/FIELD_DENIED/);
  await rejected('11 external path',()=>git({op:'add',files:['../outside']}),/PATH/);
  assert.match(fs.readFileSync(path.join(f.root,'.git'),'utf8'),/plugin-state/);
  checked('B independently addressable commit',result);f.db.close();
}
main().catch(e=>{console.error(e);process.exitCode=1;});
