import { assertLegacyExternalExecution } from '../../src/core/external-execution-policy';
import { VisualSessionManager } from '../../src/core/visual/session-manager';
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {startServer} from '../../src/server';
import {WorkspaceManager} from '../../src/core/workspace';
import {openMulti3Db} from '../../src/core/multi3/db';
import {AgentRuntime} from '../../src/core/agent-runtime';

async function main(){
  const baseDir=fs.mkdtempSync(path.join(os.tmpdir(),'m3-legacy-guard-'));
  const dataDir=path.join(baseDir,'data');
  const root=path.join(baseDir,'managed');
  const other=path.join(baseDir,'independent');
  fs.mkdirSync(root); fs.mkdirSync(other);
  const authToken='legacy-write-fixture-token-0123456789';
  const app=await startServer({port:0,baseDir,authToken,scriptedOnly:{payloads:{}}});
  try{
    const legacy=app.store.createProject({name:'old',rootPath:root,baseBranch:'main'});
    const db=openMulti3Db(path.join(dataDir,'multi3.db'));
    db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run('different-id','managed',root,Date.now());
    db.close();
    const visual=new VisualSessionManager({
      runsDir:path.join(baseDir,'terminal-logs'),
      assertExternalExecution:()=>assertLegacyExternalExecution(dataDir),
    });
    await assert.rejects(()=>visual.create({identity:{agentId:'independent',agentName:'Independent',provider:'scripted',cwd:other}}),
      /EXTERNAL_EXECUTION_REQUIRES_OS_ISOLATION/);
    assert.equal(visual.list().length,0);
    console.log('Legacy terminal refused before process creation even from an independent project');

    const response=await fetch(app.url+'/api/projects/'+legacy.id+'/plans/continue',{
      method:'POST',headers:{authorization:'Bearer '+authToken,'content-type':'application/json'},body:'{}'});
    assert.equal(response.status,403);
    assert.equal((await response.json() as any).error,'LEGACY_MULTI3_WRITE_DENIED');
    const workspaces=new WorkspaceManager(path.join(baseDir,'workspaces'),dataDir);
    const workspace=(directory:string)=>({path:directory,projectId:legacy.id,fileClaims:['out.txt']} as any);
    assert.throws(()=>workspaces.writeClaimedFile(workspace(root),'out.txt','denied'),/LEGACY_MULTI3_WRITE_DENIED/);
    workspaces.writeClaimedFile(workspace(other),'out.txt','independent');
    assert.equal(fs.readFileSync(path.join(other,'out.txt'),'utf8'),'independent');
    const runtime=new AgentRuntime(app.store,workspaces,{runsDir:path.join(baseDir,'runs'),workspacesDir:workspaces.workspacesDir});
    await assert.rejects(()=>runtime.execute({projectId:legacy.id} as any,{} as any,new AbortController().signal),/LEGACY_MULTI3_WRITE_DENIED/);
    const worker=spawn(process.execPath,[path.resolve(__dirname,'../../src/worker/worker-main.js')],{
      env:{...process.env,MDC_LEGACY_DATA_DIR:dataDir},stdio:['pipe','pipe','inherit'],
    });
    const closed=once(worker,'exit');
    const lines=createInterface({input:worker.stdout});
    const denied=new Promise<any>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('legacy worker did not reply')),5000);
      lines.on('line',line=>{
        const message=JSON.parse(line);
        if(message.type==='task.error'){clearTimeout(timer);resolve(message);}
      });
    });
    worker.stdin.write(JSON.stringify({type:'executeTask',id:'request',task:{id:'legacy-task',projectId:legacy.id},workspacePath:root,artifactDir:path.join(baseDir,'worker-output'),provider:'scripted'})+'\n');
    try {
      assert.equal((await denied).summary,'LEGACY_MULTI3_WRITE_DENIED');
      assert.equal(fs.existsSync(path.join(baseDir,'worker-output')),false);
    } finally { worker.stdin.end(); await closed; }
    assert.deepEqual(fs.readdirSync(root),[]);
    const git=(...args:string[])=>execFileSync('git',['-C',root,...args],{stdio:'ignore',windowsHide:true});
    git('init');
    git('-c','user.name=Fixture','-c','user.email=fixture@local','commit','--allow-empty','-m','initial');
    const linked=path.join(baseDir,'linked-outside');
    git('worktree','add','--detach',linked,'HEAD');
    assert.throws(()=>workspaces.writeClaimedFile(workspace(linked),'out.txt','denied'),/LEGACY_MULTI3_WRITE_DENIED/);
    assert.equal(fs.existsSync(path.join(linked,'out.txt')),false);
    console.log('Legacy Worktree linked to the managed Git repository was denied');

    console.log(JSON.stringify({legacyApi:403,workspace:'denied',agentRuntime:'denied',worker:'denied',independent:'wrote file',original:'unchanged'}));
  } finally {app.server.closeAllConnections();await app.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
