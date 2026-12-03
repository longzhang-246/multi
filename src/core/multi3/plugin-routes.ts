import { PluginGate } from './plugin-gate';
import { PluginRegistry } from './plugins';
import { PluginExamService } from './plugin-exams';
import { catalog } from './plugin-catalog';
import { Multi3Context } from './bootstrap';

export class PluginRoutes {
  private gate:PluginGate;
  private registry:PluginRegistry;
  constructor(private ctx:Multi3Context) {this.gate=new PluginGate(ctx.db,ctx.audit);this.registry=new PluginRegistry(ctx.db);}
  async handle(method:string,url:string,body:any,token:string,isAdmin:boolean) {
    if(!['GET','POST','PATCH','DELETE'].includes(method)) return {status:405,body:{error:'METHOD_NOT_ALLOWED'}};
    const parts=url.slice('/api/v3/plugins/'.length).split('/');
    try {
      if(parts[0]==='admin'){
        if(!isAdmin) return {status:403,body:{error:'BOSS_REQUIRED'}};
        switch(parts.slice(1).join('/')){
          case 'workspaces': return {status:201,body:this.gate.createWorkspace(String(body.name||''))};
          case 'install': this.registry.installBuiltin(body.pluginId);this.registry.enable(body.pluginId);break;
          case 'examine': return {status:200,body:new PluginExamService(this.ctx.db).run(body.pluginId,catalog(body.pluginId).entry)};
          case 'revoke': return {status:200,body:{ok:true,...this.registry.revoke(body.pluginId)}};
          case 'cancel': this.gate.cancel(body.runId);break;
          case 'sessions': return {status:201,body:{token:this.gate.issueSession(body.projectId,body.agentId,body.taskRunId)}};
          default: return {status:404,body:{error:'NOT_FOUND'}};
        }
        return {status:200,body:{ok:true}};
      }
      if(method==='GET'&&parts.length===2&&parts[1]==='runs'){
        return {status:200,body:{runs:this.ctx.db.prepare('SELECT id,plugin_id AS pluginId,status,error,started_at AS startedAt,ended_at AS endedAt FROM plugin_runs WHERE plugin_id=? ORDER BY rowid DESC LIMIT 100').all(parts[0])}};
      }
      if(method==='POST'&&parts.length===2&&['enable','disable'].includes(parts[1])){
        if(!isAdmin) return {status:403,body:{error:'BOSS_REQUIRED'}};
        if(!this.registry.get(parts[0])) return {status:404,body:{error:'PLUGIN_NOT_FOUND'}};
        if(parts[1]==='enable') this.registry.enable(parts[0]); else this.registry.disable(parts[0]);
        return {status:200,body:{ok:true,pluginId:parts[0],enabled:parts[1]==='enable'}};
      }
      if(method==='PATCH'&&parts.length===2&&parts[1]==='permissions'){
        if(!isAdmin) return {status:403,body:{error:'BOSS_REQUIRED'}};
        const plugin=this.registry.get(parts[0]); if(!plugin) return {status:404,body:{error:'PLUGIN_NOT_FOUND'}};
        if(!Array.isArray(body.permissions)) return {status:400,body:{error:'PERMISSIONS_REQUIRED'}};
        const manifest=JSON.parse(plugin.manifest_json); manifest.permissions=body.permissions; this.registry.update(manifest);
        return {status:200,body:{ok:true,permissions:manifest.permissions,examInvalidated:true}};
      }
      if(method==='DELETE'&&parts.length===1){
        if(!isAdmin) return {status:403,body:{error:'BOSS_REQUIRED'}};
        this.registry.uninstall(parts[0]); return {status:200,body:{ok:true}};
      }
      if(parts.length!==4||parts[0]!=='projects') return {status:404,body:{error:'NOT_FOUND'}};
      const [,project,id,action]=parts;
      if(!token) return {status:401,body:{error:'PLUGIN_IDENTITY_REQUIRED'}};
      switch(action){
        case 'challenge': return {status:201,body:this.gate.challenge(token,project,id)};
        case 'answer': return {status:200,body:this.gate.answer(token,project,id,body.challengeId,body.request)};
        case 'execute': return {status:200,body:await this.gate.execute(token,project,id,body)};
        default: return {status:404,body:{error:'NOT_FOUND'}};
      }
    }catch(error){
      const message=(error as Error).message;
      return {status:message.includes('CONFLICT')?409:403,body:{error:message}};
    }
  }
}
