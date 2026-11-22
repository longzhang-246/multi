const fs=require('node:fs'), os=require('node:os'), path=require('node:path'), {execFileSync}=require('node:child_process');
const {startServer}=require('../dist/src/server');
(async()=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'mdc-worker-stage3-'));
 fs.mkdirSync(path.join(base,'dashboard'),{recursive:true}); fs.mkdirSync(path.join(base,'workspaces'),{recursive:true});
 execFileSync('git',['init','-q'],{cwd:base}); fs.writeFileSync(path.join(base,'README.md'),'stage3\n'); execFileSync('git',['add','.'],{cwd:base}); execFileSync('git',['-c','user.email=stage3@example.invalid','-c','user.name=stage3','commit','-qm','initial'],{cwd:base}); execFileSync('git',['branch','-M','main'],{cwd:base});
 const {StateStore}=require('../dist/src/core/store'); const store=new StateStore(path.join(base,'data')); store.load();
 const project=store.createProject({name:'stage3',rootPath:base,baseBranch:'main'});
 const server=await startServer({port:0,baseDir:base,dataDir:path.join(base,'data')}); const baseUrl=server.url;
 const out={base,baseUrl,projectId:project.id,steps:[]};
 async function req(p,opt){const r=await fetch(baseUrl+p,opt);let b;try{b=await r.json()}catch{b={}};out.steps.push({p,status:r.status,body:b});return {r,b};}
 await req('/api/workers');
 const created=await req('/api/workers',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:project.id,goal:'create src/planned-1.js',payloads:{'src/planned-1.js':'module.exports = 1;\\n'}})});
 const runId=created.b.runId; let worker; let controlled=false;
 for(let i=0;i<80;i++){await new Promise(r=>setTimeout(r,100)); const list=await req('/api/workers'); worker=list.b.workers?.[0]; if(worker && worker.status==='running' && !controlled){ controlled=true; await req('/api/workers/'+worker.workerId+'/pause',{method:'POST'}); await new Promise(r=>setTimeout(r,100)); await req('/api/workers/'+worker.workerId+'/resume',{method:'POST'}); } if(worker && ['success','failed','cancelled','abnormal_exit'].includes(worker.status)) break;}
 if(worker){await req('/api/workers/'+worker.workerId);await req('/api/workers/'+worker.workerId+'/logs?limit=20');await req('/api/workers/'+worker.workerId+'/result');}
 await server.close();
 const restarted=await startServer({port:0,baseDir:base,dataDir:path.join(base,'data')});
 out.restart=worker? (await fetch(restarted.url+'/api/workers/'+worker.workerId).then(r=>r.json())):null;
 if(worker) out.restartControl=await fetch(restarted.url+'/api/workers/'+worker.workerId+'/cancel',{method:'POST'}).then(async r=>({status:r.status,body:await r.json()}));
 await restarted.close(); fs.writeFileSync(path.join(process.cwd(),'docs/evidence/v1-worker-stage3-api-e2e.json'),JSON.stringify(out,null,2)); console.log(JSON.stringify({baseUrl,worker,restart:out.restart,restartControl:out.restartControl},null,2));
})().catch(e=>{console.error(e);process.exitCode=1});




