import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../../src/server';
import {fixture} from './plugin-fixture';
import {AgentProfileService} from '../../src/core/multi3/agent-profiles';
import {RuntimeSettingsService} from '../../src/core/multi3/settings3';

async function main(){const f=fixture('gate',['file-tool']);const q={op:'list'};await assert.rejects(()=>f.registry.invokeProcessed('file-tool',q,['file.read']),/AUTHORIZATION_REQUIRED/);await assert.rejects(()=>f.registry.invoke('file-tool',q,async()=>true),/AUTHORIZATION_REQUIRED/);const g=f.gate.authorize(f.token,f.projectId,'file-tool',q);await f.gate.consume(f.token,f.projectId,'file-tool',q,g);await assert.rejects(()=>f.gate.consume(f.token,f.projectId,'file-tool',q,g),/GRANT_INVALID/);
  const project=f.projectId;
  const earlyTask=f.activePlan('dev');
  fs.writeFileSync(path.join(f.base,'.scripted-only'),'fixture');
  const admin='plugin-fixture-admin-token-000000000';
  const app=await startServer({port:0,baseDir:f.base,dataDir:f.base,authToken:admin,scriptedOnly:{payloads:{}}});
  try {
    const request=(route:string,token:string,body:unknown)=>fetch(app.url+'/api/v3/plugins/'+route,{
      method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body),
    });
    const execute='projects/'+project+'/file-tool/execute';
    assert.equal((await request('admin/install',f.token,{pluginId:'file-tool'})).status,403);
    assert.equal((await request(execute,admin,q)).status,403);
    assert.equal((await request(execute,f.token,{...q,agentId:'forged'})).status,403);
    const response=await request(execute,f.token,q);
    assert.equal(response.status,200);
    assert.deepEqual((await response.json() as any).output,{files:[]});
    const taskCandidates=await fetch(app.url+'/api/v3/tasks/'+earlyTask+'/plugin-candidates',{method:'POST',headers:{authorization:'Bearer '+admin,'content-type':'application/json'},body:JSON.stringify({taskType:'file'})});
    assert.equal(taskCandidates.status,200);
    assert.ok((await taskCandidates.json() as any).candidates.some((c:any)=>c.pluginId==='file-tool'));
    const assignment=f.db.prepare("SELECT id FROM plugin_assignments WHERE task_id=? AND status='SUGGESTED'").get(earlyTask) as any;
    assert.ok(assignment?.id);
    const confirmed=await fetch(app.url+'/api/v3/plugin-assignments/'+assignment.id+'/confirm',{method:'POST',headers:{authorization:'Bearer '+admin,'content-type':'application/json'},body:'{}'});
    assert.equal(confirmed.status,200);
    assert.equal(f.db.prepare('SELECT status FROM plugin_assignments WHERE id=?').get(assignment.id).status,'CONFIRMED');
    const deniedExec=await fetch(app.url+'/api/v3/plugin-assignments/'+assignment.id+'/execute',{method:'POST',headers:{authorization:'Bearer '+f.token,'content-type':'application/json'},body:JSON.stringify({token:f.token,input:q})});
    assert.equal(deniedExec.status,403);
    const executed=await fetch(app.url+'/api/v3/plugin-assignments/'+assignment.id+'/execute',{method:'POST',headers:{authorization:'Bearer '+admin,'content-type':'application/json'},body:JSON.stringify({token:f.token,input:q})});
    assert.equal(executed.status,200);
    assert.equal(f.db.prepare('SELECT status FROM plugin_assignments WHERE id=?').get(assignment.id).status,'EXECUTED');
    const claimResp=await fetch(app.url+'/api/v3/tasks/'+earlyTask+'/claim',{method:'POST',headers:{authorization:'Bearer '+admin,'content-type':'application/json'},body:JSON.stringify({owner:'dev',idempotencyKey:'http-claim-1'})});
    assert.equal(claimResp.status,200);
    const claimed=await claimResp.json() as any;
    const completeResp=await fetch(app.url+'/api/v3/tasks/'+earlyTask+'/complete',{method:'POST',headers:{authorization:'Bearer '+admin,'content-type':'application/json'},body:JSON.stringify({runId:claimed.runId,fencingToken:claimed.fencingToken,result:{ok:true}})});
    assert.equal(completeResp.status,200);
    assert.equal(f.db.prepare('SELECT status FROM plan_tasks WHERE id=?').get(earlyTask).status,'COMPLETED');    const candidates=await fetch(app.url+'/api/v3/plugin-candidates',{method:'POST',headers:{authorization:'Bearer '+admin,'content-type':'application/json'},body:JSON.stringify({agentId:'dev',taskType:'file'})});
    assert.equal(candidates.status,200);
    assert.ok((await candidates.json() as any).candidates.some((c:any)=>c.pluginId==='file-tool'));

  } finally {app.server.closeAllConnections();await app.close();}
  f.ctx.agents.register(project,{id:'pending',name:'Pending',role:'developer',examStatus:'PENDING'});
  assert.throws(()=>f.gate.issueSession(project,'pending'),/AGENT_EXAM_REQUIRED/);
  const tester=f.member('tester','tester'); f.qualify(tester,'file-tool');
  await assert.rejects(()=>f.gate.execute(tester,project,'file-tool',{op:'create',path:'no.txt',content:'no'}),/PLUGIN_PERMISSION_DENIED/);
  const credential=f.ctx.exams.record('tester','tester',90,{fixture:'scripted'},{provider:'scripted',model:'fixture',modelVersion:'2'}).credentialId!;
  new AgentProfileService(f.db,f.ctx.audit).save({agentId:'tester',credentialId:credential});
  await assert.rejects(()=>f.gate.execute(tester,project,'file-tool',q),/AGENT_CREDENTIAL_INVALID/);
  const updated=f.gate.issueSession(project,'tester');
  await assert.rejects(()=>f.gate.execute(updated,project,'file-tool',q),/JOINT_EXAM_REQUIRED/);
  const taskId=f.activePlan('dev');
  const claim=f.ctx.scheduler.claim(taskId,'worker','plugin-test-task');
  const worker=f.gate.issueSession(project,'dev',claim.runId);
  await f.gate.execute(worker,project,'file-tool',q);
  const fenced=f.gate.authorize(worker,project,'file-tool',q);
  f.db.prepare('UPDATE task_leases SET fencing_token=fencing_token+1 WHERE task_id=?').run(taskId);
  await assert.rejects(()=>f.gate.consume(worker,project,'file-tool',q,fenced),/PLUGIN_WORKER_STALE/);
  f.gate.cancel(fenced.runId);
  const revoked=f.gate.authorize(f.token,project,'file-tool',q);
  f.registry.disable('file-tool');
  await assert.rejects(()=>f.gate.consume(f.token,project,'file-tool',q,revoked),/PLUGIN_GRANT_INVALID/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM plugin_locks WHERE run_id=?').get(revoked.runId).n,0);
  f.registry.enable('file-tool');
  await assert.rejects(()=>f.gate.execute(f.token,project,'file-tool',q),/PLUGIN_EXAM_INVALID/);
  f.db.close();}
main().catch(e=>{console.error(e);process.exitCode=1;});
