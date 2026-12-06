import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {runProcess} from '../../src/core/exec';
import {assertLegacyExternalExecution,HOST_EXECUTION_DENIED} from '../../src/core/external-execution-policy';
import {CodexProvider} from '../../src/core/providers/codex';
import {chatWithCodex} from '../../src/core/codex-chat';
import {startWorkBuddyGateway} from '../../src/core/workbuddy-gateway';
import {AutoRunner} from '../../src/core/multi3/auto-runner';
import {windowsProcessStart} from '../../src/core/multi3/runner-delivery';
import {fixture} from './plugin-fixture';

async function main(){
  const f=fixture('host-denial',[]);
  const marker=path.join(f.base,'should-not-run');
  const args=['-e','require("node:fs").writeFileSync(process.argv[1],"bad")',marker];
  assert.throws(()=>assertLegacyExternalExecution(path.join(f.base,'missing')),new RegExp(HOST_EXECUTION_DENIED));
  const result=await runProcess({file:process.execPath,args,display:'fixture'},{cwd:f.root,enforceAllowlist:false,useJobObject:false});
  assert.equal(result.exitCode,126);
  assert.equal(result.pid,undefined);
  assert.equal(result.stderr,HOST_EXECUTION_DENIED);
  const task=f.activePlan();
  const runner=new AutoRunner(f.db,f.ctx.scheduler,f.ctx.audit,{command:[process.execPath,...args]});
  await assert.rejects(()=>runner.runOnce(),new RegExp(HOST_EXECUTION_DENIED));
  assert.equal(f.db.prepare('SELECT count(*) n FROM task_runs WHERE task_id=?').get(task).n,0);
  assert.equal((await new CodexProvider().run({} as any)).summary,HOST_EXECUTION_DENIED);
  assert.equal((await chatWithCodex({messages:[],cwd:f.root})).reason,HOST_EXECUTION_DENIED);
  const prior=process.env.MDC_WORKBUDDY_CLI;
  const cli=path.join(f.base,'dummy.cmd'); fs.writeFileSync(cli,'@exit /b 99');
  process.env.MDC_WORKBUDDY_CLI=cli;
  const gateway=await startWorkBuddyGateway();
  assert.ok(gateway);
  try {
    const response=await fetch(gateway.baseUrl+'/chat/completions',{
      method:'POST',headers:{authorization:'Bearer '+gateway.token,'content-type':'application/json'},
      body:JSON.stringify({messages:[{role:'user',content:'fixture'}]}),
    });
    assert.match(await response.text(),new RegExp(HOST_EXECUTION_DENIED));
  } finally {
    gateway.close();
    if(prior===undefined)delete process.env.MDC_WORKBUDDY_CLI;
    else process.env.MDC_WORKBUDDY_CLI=prior;
  }
  assert.equal(fs.existsSync(marker),false);
  if(process.platform==='win32'){
    const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
    const exited=once(child,'exit');
    try {assert.match(windowsProcessStart(child.pid!)??'',/^\d+$/);}
    finally{child.kill();await exited;}
    assert.equal(windowsProcessStart(child.pid!),null);
  }
  f.db.close();
  console.log(JSON.stringify({singleProjectRunner:'DENIED',genericProcess:'DENIED',missingDb:'DENIED',codex:'DENIED',workbuddy:'DENIED',markerCreated:false}));
}
main().catch(e=>{console.error(e);process.exitCode=1;});
