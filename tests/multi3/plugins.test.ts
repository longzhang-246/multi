import assert from 'node:assert/strict';
import {fixture} from './plugin-fixture';
import {AgentProfileService} from '../../src/core/multi3/agent-profiles';

async function main(){const f=fixture('gate',['file-tool']);const q={op:'list'};await assert.rejects(()=>f.registry.invokeProcessed('file-tool',q,['file.read']),/AUTHORIZATION_REQUIRED/);await assert.rejects(()=>f.registry.invoke('file-tool',q,async()=>true),/AUTHORIZATION_REQUIRED/);const g=f.gate.authorize(f.token,f.projectId,'file-tool',q);await f.gate.consume(f.token,f.projectId,'file-tool',q,g);await assert.rejects(()=>f.gate.consume(f.token,f.projectId,'file-tool',q,g),/GRANT_INVALID/);
  const project=f.projectId;
  f.ctx.agents.register(project,{id:'pending',name:'Pending',role:'developer',examStatus:'PENDING'});
  assert.throws(()=>f.gate.issueSession(project,'pending'),/AGENT_EXAM_REQUIRED/);
  const tester=f.member('tester','tester'); f.qualify(tester,'file-tool');
  await assert.rejects(()=>f.gate.execute(tester,project,'file-tool',{op:'create',path:'no.txt',content:'no'}),/PLUGIN_PERMISSION_DENIED/);
  const credential=f.ctx.exams.record('tester','tester',90,{fixture:'scripted'},{provider:'scripted',model:'fixture',modelVersion:'2'}).credentialId!;
  new AgentProfileService(f.db,f.ctx.audit).save({agentId:'tester',credentialId:credential});
  await assert.rejects(()=>f.gate.execute(tester,project,'file-tool',q),/AGENT_CREDENTIAL_INVALID/);
  const updated=f.gate.issueSession(project,'tester');
  await assert.rejects(()=>f.gate.execute(updated,project,'file-tool',q),/JOINT_EXAM_REQUIRED/);
  const revoked=f.gate.authorize(f.token,project,'file-tool',q);
  f.registry.disable('file-tool');
  await assert.rejects(()=>f.gate.consume(f.token,project,'file-tool',q,revoked),/PLUGIN_GRANT_INVALID/);
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM plugin_locks WHERE run_id=?').get(revoked.runId).n,0);
  f.registry.enable('file-tool');
  await assert.rejects(()=>f.gate.execute(f.token,project,'file-tool',q),/PLUGIN_EXAM_INVALID/);
  f.db.close();}
main().catch(e=>{console.error(e);process.exitCode=1;});
