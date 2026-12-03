import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Multi3Db, sha256, canonicalJson, now, transaction } from './db';
import { AuditLog } from './audit';
import { AgentProfileService } from './agent-profiles';
import { ApprovalCenter } from './approvals';
import { BudgetService } from './budget';
import { ProjectService } from './projects';
import { ProjectModeService } from './project-modes';
import { catalog, descriptor, requiredPermission } from './plugin-catalog';
import { AgentPluginExamService } from './agent-plugin-exams';
import { PluginExamService } from './plugin-exams';
import { fileOperation, gitOperation, privateStore, safePath } from './plugin-resources';
import { runTests, verifyTestEvidence } from './plugin-tests';

interface Grant { runId:string; nonce:string }
export class PluginGate {
  private profiles:AgentProfileService;
  private exams:PluginExamService;
  private joint:AgentPluginExamService;
  private budget:BudgetService;
  private modes:ProjectModeService;
  private store?:ReturnType<typeof privateStore>;
  constructor(private db:Multi3Db,private audit:AuditLog) {
    this.profiles=new AgentProfileService(db,audit);
    this.exams=new PluginExamService(db);this.joint=new AgentPluginExamService(db);
    this.budget=new BudgetService(db,audit);
    this.modes=new ProjectModeService(db,new ApprovalCenter(db,audit));
  }
  private dirs() { return this.store??=privateStore(this.db.name); }
  // Control-plane methods are exposed only through the authenticated admin route.
  createWorkspace(name:string) {
    const root=path.join(this.dirs().pool,crypto.randomUUID());
    fs.mkdirSync(root);
    return transaction(this.db,()=>{
      const id=new ProjectService(this.db,this.audit).create(name,root);
      this.db.prepare('INSERT INTO plugin_roots VALUES(?,?)').run(id,root);
      return {projectId:id,root};
    });
  }
  private project(projectId:string) {
    const p=this.db.prepare("SELECT r.directory,p.root_path,m.status FROM projects p JOIN project_meta m ON m.project_id=p.id LEFT JOIN plugin_roots r ON r.project_id=p.id WHERE p.id=? AND m.status='ACTIVE'").get(projectId) as any;
    if(!p) throw new Error('PLUGIN_PROJECT_DENIED');
    const root=fs.realpathSync.native(p.root_path);
    if(p.directory){
      if(p.directory!==p.root_path || path.dirname(p.directory)!==this.dirs().pool || fs.realpathSync.native(p.directory)!==p.directory) throw new Error('PLUGIN_PROJECT_DENIED');
      return root;
    }
    return this.modes.executionRoot(projectId);
  }
  private mutating(id:string,q:any):boolean {
    if(id==='file-tool') return ['create','write','modify','delete'].includes(q.op);
    if(id==='git-tool') return ['add','commit','branch-create'].includes(q.op);
    return false;
  }
  issueSession(projectId:string,agentId:string,taskRunId?:string) {
    this.project(projectId);
    const credential=this.profiles.activeCredential(agentId);
    if(!credential) throw new Error('AGENT_EXAM_REQUIRED');
    const token=crypto.randomBytes(32).toString('base64url');
    transaction(this.db,()=>{
      this.db.prepare('INSERT INTO plugin_sessions VALUES(?,?,?,?,?,?)').run(sha256(token),agentId,projectId,credential.credentialId,taskRunId??null,now()+15*60000);
      this.identity(token,projectId);
    });
    return token;
  }
  private identity(token:string,projectId:string) {
    const s=this.db.prepare('SELECT * FROM plugin_sessions WHERE token_hash=? AND expires_at>?').get(sha256(token),now());
    if(!s || s.project_id!==projectId) throw new Error('PLUGIN_IDENTITY_DENIED');
    const member=this.db.prepare('SELECT 1 FROM project_agents WHERE project_id=? AND agent_id=?').get(projectId,s.agent_id);
    const active=this.profiles.activeCredential(s.agent_id);
    if(!member || !active || active.credentialId!==s.credential_id) throw new Error('AGENT_CREDENTIAL_INVALID');
    if(s.task_run_id && !this.db.prepare("SELECT 1 FROM task_runs r JOIN task_run_credentials c ON c.task_run_id=r.id JOIN task_leases l ON l.task_id=r.task_id AND l.fencing_token=r.fencing_token JOIN plan_tasks t ON t.id=r.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE r.id=? AND r.developer_agent_id=? AND c.credential_id=? AND p.project_id=? AND r.status='RUNNING' AND t.status='RUNNING' AND v.status='ACTIVE' AND l.lease_expires_at>?").get(s.task_run_id,s.agent_id,s.credential_id,projectId,now())) throw new Error('PLUGIN_WORKER_STALE');
    return s;
  }
  private context(token:string,projectId:string,pluginId:string) {
    const s=this.identity(token,projectId);
    const p=this.db.prepare('SELECT * FROM plugins WHERE id=?').get(pluginId);
    if(!p?.enabled) throw new Error('PLUGIN_DISABLED');
    const manifest=JSON.parse(p.manifest_json),entry=catalog(pluginId).entry;
    if(manifest.entry!==entry) throw new Error('PLUGIN_ENTRY_UNTRUSTED');
    const profile=this.profiles.get(s.agent_id);
    if([profile.provider,profile.model,profile.model_version].some(x=>!x||x==='unspecified')) throw new Error('MODEL_IDENTITY_REQUIRED');
    const binding={agentId:s.agent_id,credentialId:s.credential_id,provider:profile.provider,model:profile.model,
      modelVersion:profile.model_version,pluginId,entryPath:entry};
    const exam=this.exams.current(pluginId,entry);
    if(!exam?.valid) throw new Error('PLUGIN_EXAM_INVALID');
    return {s,p,manifest,binding,exam};
  }
  challenge(token:string,project:string,id:string) {return this.joint.issue(this.context(token,project,id).binding,sha256(token));}
  answer(token:string,project:string,id:string,challenge:string,request:any) {
    return this.joint.answer(this.context(token,project,id).binding,sha256(token),challenge,request);
  }
  private check(token:string,projectId:string,id:string,q:any) {
    const ctx=this.context(token,projectId,id);
    this.joint.assertQualified(ctx.binding);
    const api=descriptor(id,ctx.binding.entryPath);
    api.run(q,()=>true);
    const perm=requiredPermission(id,q.op);
    if(!JSON.parse(ctx.exam.permissions_json).includes(perm) || !this.profiles.can(ctx.s.agent_id,perm)) throw new Error('PLUGIN_PERMISSION_DENIED');
    const root=this.project(projectId);
    if(this.mutating(id,q)) {
      const paths=Array.isArray(q.files)?q.files:(q.path?[q.path]:[]);
      if(paths.length) for(const item of paths) this.modes.assertWritable(projectId,String(item));
      else if(this.modes.get(projectId).mode==='new') this.modes.assertExecutionAllowed(projectId);
      else throw new Error('PROJECT_PATH_REQUIRED');
    }
    if(ctx.manifest.cost && (ctx.manifest.cost.currency!=='USD' || !Number.isFinite(ctx.manifest.cost.perCall) || ctx.manifest.cost.perCall<0)) throw new Error('PLUGIN_PRICE_INVALID');
    const generation=this.db.prepare('SELECT generation FROM plugin_epochs WHERE plugin_id=?').get(id)?.generation??0;
    return {...ctx,perm,root,generation,api};
  }
  private release(runId:string,status:string,err?:string) {
    const grant=this.db.prepare('SELECT budget_id FROM plugin_grants WHERE run_id=?').get(runId);
    this.db.prepare('UPDATE plugin_runs SET status=?,error=?,ended_at=? WHERE id=?').run(status,err??null,now(),runId);
    this.db.prepare('DELETE FROM plugin_locks WHERE run_id=?').run(runId);
    if(grant) this.budget.release(grant.budget_id);
  }
  private orphaned() {
    const rows=this.db.prepare("SELECT g.run_id,g.owner_pid FROM plugin_grants g JOIN plugin_runs r ON r.id=g.run_id WHERE r.status IN ('AUTHORIZED','RUNNING','CANCEL_REQUESTED')").all();
    for(const row of rows) {
      try {process.kill(row.owner_pid,0);} catch(e) {
        if((e as NodeJS.ErrnoException).code==='ESRCH') this.release(row.run_id,'FAILED','PLUGIN_OWNER_EXITED');
      }
    }
    const expired=this.db.prepare("SELECT r.id FROM plugin_runs r JOIN plugin_grants g ON g.run_id=r.id WHERE g.consumed_at IS NULL AND r.status IN ('AUTHORIZED','CANCEL_REQUESTED') AND g.expires_at<=?").all(now());
    for(const r of expired) this.release(r.id,'FAILED','PLUGIN_GRANT_EXPIRED');
  }
  authorize(token:string,projectId:string,id:string,q:any):Grant {
    transaction(this.db,()=>this.orphaned());
    return transaction(this.db,()=>{
      const ctx=this.check(token,projectId,id,q);
      const runId=crypto.randomUUID(), nonce=crypto.randomBytes(32).toString('hex');
      const resources=['project:'+projectId];
      if(id==='git-tool') resources.push('repo:'+projectId);
      if(id==='file-tool' && q.path && q.path!=='.') resources.push('file:'+safePath(ctx.root,q.path).toLowerCase());
      const reservation=this.budget.reserve(projectId,'plugin:'+runId,Number(ctx.manifest.cost?.perCall||0));
      this.db.prepare("INSERT INTO plugin_runs(id,plugin_id,status,input_json,started_at) VALUES(?,?,'AUTHORIZED',?,?)").run(runId,id,canonicalJson(q),now());
      this.db.prepare('INSERT INTO plugin_grants VALUES(?,?,?,?,?,?,?,?,?,?,?,NULL,?,?,?)').run(runId,sha256(nonce),sha256(token),projectId,ctx.s.agent_id,ctx.p.version,ctx.exam.file_hash,ctx.generation,ctx.perm,sha256(canonicalJson(q)),now()+15000,reservation.reservationId,ctx.root,process.pid);
      for(const resource of resources) {
        if(!this.db.prepare('INSERT OR IGNORE INTO plugin_locks VALUES(?,?)').run(resource,runId).changes) throw new Error('PLUGIN_RESOURCE_CONFLICT');
      }
      return {runId,nonce};
    });
  }
  cancel(runId:string) {
    const changed=this.db.prepare("UPDATE plugin_runs SET status='CANCEL_REQUESTED' WHERE id=? AND status IN ('AUTHORIZED','RUNNING')").run(runId);
    if(!changed.changes) throw new Error('PLUGIN_RUN_NOT_ACTIVE');
    const row=this.db.prepare('SELECT consumed_at FROM plugin_grants WHERE run_id=?').get(runId);
    if(row && !row.consumed_at) transaction(this.db,()=>this.release(runId,'CANCELLED','PLUGIN_CANCELLED'));
  }
  async execute(token:string,project:string,id:string,input:any) {
    const q=JSON.parse(canonicalJson(input));
    const grant=this.authorize(token,project,id,q);
    return this.consume(token,project,id,q,grant);
  }
  async consume(token:string,project:string,id:string,input:any,grant:Grant) {
    const q=JSON.parse(canonicalJson(input));
    const ctx=transaction(this.db,()=>{
      const row=this.db.prepare("SELECT g.* FROM plugin_grants g JOIN plugin_runs r ON r.id=g.run_id WHERE r.id=? AND r.plugin_id=? AND r.status='AUTHORIZED' AND g.consumed_at IS NULL AND g.expires_at>?").get(grant.runId,id,now());
      if(!row || row.nonce_hash!==sha256(grant.nonce) || row.session_hash!==sha256(token) || row.project_id!==project || row.request_hash!==sha256(canonicalJson(q))) throw new Error('PLUGIN_GRANT_INVALID');
      const c=this.check(token,project,id,q);
      if(c.generation!==row.generation||c.exam.file_hash!==row.package_hash||c.p.version!==row.package_version||c.perm!==row.permission||c.root!==row.repo_root) throw new Error('PLUGIN_GRANT_STALE');
      this.db.prepare('UPDATE plugin_grants SET consumed_at=? WHERE run_id=?').run(now(),grant.runId);
      this.db.prepare("UPDATE plugin_runs SET status='RUNNING' WHERE id=?").run(grant.runId);
      return c;
    });
    const active=()=>{
      if(this.db.prepare('SELECT status FROM plugin_runs WHERE id=?').get(grant.runId)?.status!=='RUNNING') throw new Error('PLUGIN_CANCELLED');
      const current=this.check(token,project,id,q);
      if (current.generation!==ctx.generation || current.exam.file_hash!==ctx.exam.file_hash ||
          current.p.version!==ctx.p.version || current.perm!==ctx.perm || current.root!==ctx.root ||
          current.exam.id!==ctx.exam.id) {
        throw new Error('PLUGIN_GRANT_STALE');
      }
    };
    const complete=(output:any)=>{
      active();
      const state=id==='test-runner' && output.status!=='PASS' ? (output.status==='TIMEOUT'?'TIMEOUT':'FAILED'):'COMPLETED';
      this.db.prepare('UPDATE plugin_runs SET status=?,output_json=?,ended_at=? WHERE id=?').run(state,JSON.stringify(output),now(),grant.runId);
      this.db.prepare('DELETE FROM plugin_locks WHERE run_id=?').run(grant.runId);
      const budget=this.db.prepare('SELECT budget_id FROM plugin_grants WHERE run_id=?').get(grant.runId);
      const charged=Number(ctx.manifest.cost?.perCall||0);
      this.budget.settle(budget.budget_id,charged);
      this.db.prepare('INSERT OR IGNORE INTO plugin_usage (id,plugin_id,run_id,cost_usd,created_at) VALUES (?,?,?,?,?)').run(crypto.randomUUID(),id,grant.runId,charged,now());
      this.audit.append({ projectId: project, correlationId: grant.runId, actorType: 'AI',
        actorId: ctx.s.agent_id, action: 'PLUGIN_' + q.op.toUpperCase(), targetType: id,
        targetId: ctx.root, afterHash: output.commitSha || output.after || sha256(canonicalJson(output)),
        result: state === 'COMPLETED' ? 'OK' : 'FAILED' });
      if(this.mutating(id,q)) this.modes.markWritten(project);
      return {runId:grant.runId,output};
    };
    try {
      if(id==='test-runner') {
        const abort=new AbortController();
        const poll=setInterval(()=>{try{active();}catch{abort.abort();}},100);
        try{
          const folder=path.join(this.dirs().state,grant.runId);
          const report=await ctx.api.run(q,req=>runTests(ctx.root,folder,req,abort.signal,pid=>{this.db.prepare('UPDATE plugin_grants SET owner_pid=? WHERE run_id=?').run(pid,grant.runId);}));
          verifyTestEvidence(folder,report);
          return transaction(this.db,()=>complete(report));
        }finally{clearInterval(poll);}
      }
      return transaction(this.db,()=>{
        active();
        const output=ctx.api.run(q,req=>{
          if(id==='git-tool') return gitOperation(ctx.root,path.join(this.dirs().state,project+'.git'),req);
          return fileOperation(ctx.root,req,()=>new ApprovalCenter(this.db,this.audit).consume(req.approvalId,{
            targetType:'PLUGIN_FILE',targetId:project,targetHash:sha256(canonicalJson({projectId:project,path:path.relative(ctx.root,safePath(ctx.root,req.path)).replace(/\\/g,'/'),sha256:req.expectedSha256})),purpose:'FILE_DELETE'}));
        });
        return complete(output);
      });
    }catch(error) {
      transaction(this.db,()=>this.release(grant.runId,(error as Error).message==='PLUGIN_CANCELLED'?'CANCELLED':'FAILED',(error as Error).message));
      throw error;
    }
  }
}
