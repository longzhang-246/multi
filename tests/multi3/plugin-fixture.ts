import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createMulti3Context } from '../../src/core/multi3/bootstrap';
import { canonicalJson, sha256 } from '../../src/core/multi3/db';
import { PluginGate } from '../../src/core/multi3/plugin-gate';
import { PluginRegistry } from '../../src/core/multi3/plugins';
import { catalog } from '../../src/core/multi3/plugin-catalog';
import { PluginExamService } from '../../src/core/multi3/plugin-exams';
import { AgentProfileService } from '../../src/core/multi3/agent-profiles';
import { ExamService } from '../../src/core/multi3/governance';

export function fixture(label:string,plugins:string[]) {
  const base=fs.mkdtempSync(path.join(process.env.M3_PLUGIN_EVIDENCE||os.tmpdir(),label+'-'));
  const ctx=createMulti3Context(path.join(base,'multi3.db'),path.join(base,'multi3.audit.anchor.json')),db=ctx.db;
  const gate=new PluginGate(db,ctx.audit),registry=new PluginRegistry(db);
  const {root,projectId}=gate.createWorkspace(label);
  for(const id of plugins) {
    registry.installBuiltin(id);registry.enable(id);
    new PluginExamService(db).run(id,catalog(id).entry);
  }
  function member(id:string,role='developer') {
    ctx.agents.register(projectId,{id,name:id,role,examStatus:'PENDING'});
    const c=ctx.exams.record(id,role,ExamService.PASS_ANSWERS , {provider:'scripted',model:'fixture',modelVersion:'1'}).credentialId!;
    new AgentProfileService(db,ctx.audit).save({agentId:id,credentialId:c});
    return gate.issueSession(projectId,id);
  }
  function qualify(token:string,plugin:string) {
    const c=gate.challenge(token,projectId,plugin);
    const op:Record<string,string>={'Return the SHA-256 of the named file':'hash','Read the named file as text':'read','List the repository branches':'branch-list','Inspect working tree status':'status','Run only unit tests':'unit','Compile the TypeScript project':'compile'};
    const request=c.path?{op:op[c.prompt],path:c.path}:{op:op[c.prompt]};
    const result=gate.answer(token,projectId,plugin,c.id,request);
    assert.ok(result.passed && result.scripted);return {c,request,result};
  }
  const token=member('dev');
  for(const p of plugins) qualify(token,p);
  const run=async(id:string,q:any)=>(await gate.execute(token,projectId,id,q)).output;
  const keys=crypto.generateKeyPairSync('ed25519');
  ctx.plans.createBoss('boss',keys.publicKey.export({type:'spki',format:'pem'}).toString());
  ctx.plans.createSession('boss-session','boss',Date.now()+600000);
  function deletion(name:string,hash:string) {
    const payload={approvalId:crypto.randomUUID(),bossId:'boss',sessionId:'boss-session',targetType:'PLUGIN_FILE',targetId:projectId,
      targetHash:sha256(canonicalJson({projectId,path:name,sha256:hash})),purpose:'FILE_DELETE',decision:'APPROVED' as const,
      nonce:crypto.randomUUID(),issuedAt:Date.now(),expiresAt:Date.now()+30000};
    ctx.approvals.create({...payload,signature:crypto.sign(null,Buffer.from(canonicalJson(payload)),keys.privateKey).toString('base64')});
    return payload.approvalId;
  }
  function activePlan(owner='dev') {
    const req='req-'+crypto.randomUUID(),rv='rv-'+crypto.randomUUID(),plan='plan-'+crypto.randomUUID(),pv='pv-'+crypto.randomUUID(),task='task-'+crypto.randomUUID();
    const snapshot={projectId,requirementVersionId:rv,goal:'fixture goal',tasks:[{taskKey:'T',title:'fixture task',ownerAgentId:owner,dependsOn:[],acceptance:['ok'],outputArtifacts:[]}],expectedArtifacts:[{path:'out.txt',required:true}]};const hash=sha256(canonicalJson(snapshot));
    db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run(req,projectId,'fixture goal',Date.now());
    db.prepare("INSERT INTO requirement_versions VALUES (?,?,1,?,'{}','FROZEN',?)").run(rv,req,hash,Date.now());
    db.prepare('INSERT INTO plans VALUES (?,?,?,?)').run(plan,projectId,rv,Date.now());
    db.prepare("INSERT INTO plan_versions VALUES (?,?,1,?,?,'PROPOSED',?)").run(pv,plan,hash,JSON.stringify(snapshot),Date.now());
    db.prepare("INSERT INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES (?,?,'T','fixture task',?,'[]','[]','READY')").run(task,pv,owner);
    const payload={approvalId:crypto.randomUUID(),bossId:'boss',sessionId:'boss-session',targetType:'PLAN',targetId:pv,targetHash:hash,purpose:'PLAN_APPROVAL',decision:'APPROVED' as const,nonce:crypto.randomUUID(),issuedAt:Date.now(),expiresAt:Date.now()+60000};
    ctx.approvals.create({...payload,signature:crypto.sign(null,Buffer.from(canonicalJson(payload)),keys.privateKey).toString('base64')});
    ctx.plans.approve(pv,payload.approvalId);ctx.plans.activate(pv);
    return task;
  }
  function planApproval(pv:string){const row=db.prepare('SELECT content_hash FROM plan_versions WHERE id=?').get(pv) as any;const payload={approvalId:crypto.randomUUID(),bossId:'boss',sessionId:'boss-session',targetType:'PLAN',targetId:pv,targetHash:row.content_hash,purpose:'PLAN_APPROVAL',decision:'APPROVED' as const,nonce:crypto.randomUUID(),issuedAt:Date.now(),expiresAt:Date.now()+60000};ctx.approvals.create({...payload,signature:crypto.sign(null,Buffer.from(canonicalJson(payload)),keys.privateKey).toString('base64')});return payload.approvalId;}
  console.log(JSON.stringify({base,root,projectId,provider:'scripted'}));
  return {base,ctx,db,root,projectId,token,gate,registry,member,qualify,run,deletion,activePlan,planApproval};
}
export function checked(name:string,actual:unknown) { console.log(JSON.stringify({name,actual})); }
export async function rejected(name:string,fn:()=>unknown,expected:RegExp) {
  try {await fn();} catch(e) {
    assert.match((e as Error).message,expected);
    checked(name,{rejected:(e as Error).message}); return;
  }
  assert.fail('expected rejection: '+name);
}
