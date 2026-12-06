'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {canonicalJson,sha256}=require('../dist/src/core/multi3/json-hash');
const {ExamService}=require('../dist/src/core/multi3/governance');
const {AgentProfileService}=require('../dist/src/core/multi3/agent-profiles');

/** Dedicated transport fixture only. It cannot issue a real AI exam or authorize a command. */
function createWorkerCopyFixture(context,root,deployment,approve,expiresAt) {
  const execute=deployment.scope==='CODEX_NDJSON_FIXTURE_ONLY; OS isolation UNPROVEN';
  if(path.resolve(context.db.name)!==path.join(root,'controller-data','multi3.db') ||
     context.db.prepare('SELECT COUNT(*) AS n FROM projects').get().n!==0 ||
     (!execute && deployment.scope!=='PROJECT_COPY_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN')) {
    throw new Error('DEDICATED_COPY_FIXTURE_DATABASE_REQUIRED');
  }
  const project=path.join(root,'fixture-source');fs.mkdirSync(project);
  const git=path.join(process.env.ProgramFiles,'Git/cmd/git.exe');
  const gitRun=args=>execFileSync(git,['-c','core.hooksPath='+path.join(root,'disabled-hooks'),
    '-c','core.fsmonitor=false','-c','user.name=Multi3 Transport Fixture','-c','user.email=fixture@localhost',...args],
    {cwd:project,encoding:'utf8',windowsHide:true,shell:false,
      env:{...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0'}});
  gitRun(['init','--template=','--initial-branch=copy-fixture']);
  let names;
  if (execute) {
    names=['events.cjs','events.test.cjs'];
    const fixture=path.join(__dirname,'../tests/fixtures/worker-codex-ndjson');
    for (const name of names) fs.copyFileSync(path.join(fixture,name),path.join(project,name),fs.constants.COPYFILE_EXCL);
  } else {
    fs.mkdirSync(path.join(project,'src'));fs.mkdirSync(path.join(project,'assets'));
    fs.writeFileSync(path.join(project,'README.md'),'Transport fixture only. No AI development or OS isolation claim.\n');
    fs.writeFileSync(path.join(project,'src','示例.ts'),'export const fixture = "approved copy only";\n');
    fs.writeFileSync(path.join(project,'assets','binary.dat'),Buffer.from([0,255,1,254,2,253]));
    names=['README.md','assets/binary.dat','src/示例.ts'];
  }
  gitRun(['add','--',...names]);gitRun(['commit','-m','worker fixture baseline']);
  if (!execute) {
    fs.writeFileSync(path.join(project,'user-wip.txt'),'preserve this uncommitted fixture file\n');
    names.push('user-wip.txt');
  }
  const files=names.map(name=>{const bytes=fs.readFileSync(path.join(project,name));
    return {path:name,size:bytes.length,sha256:sha256(bytes),base64:bytes.toString('base64')};});
  const manifest=files.map(({path,size,sha256})=>({path,size,sha256})).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const projectId=deployment.projectId;
  context.db.prepare('INSERT INTO projects VALUES (?,?,?,?)').run(projectId,'LOCAL TRANSPORT FIXTURE; NOT REAL AI',project,Date.now());
  context.db.prepare("INSERT INTO agents VALUES ('transport-fixture','local mechanism fixture','developer','PENDING','[]')").run();
  context.db.prepare('INSERT INTO project_agents VALUES (?,?)').run(projectId,'transport-fixture');
  const exam=new ExamService(context.db,context.audit).record('transport-fixture','developer',ExamService.PASS_ANSWERS,
    {provider:'scripted',model:'transport-fixture-not-real-ai',modelVersion:'mechanism-only'});
  new AgentProfileService(context.db,context.audit).save({agentId:'transport-fixture',credentialId:exam.credentialId});
  const planSnapshot={projectId,requirementVersionId:'copy-rv',goal:execute?'Repair a fixed NDJSON fixture in the Windows worker':'Copy an approved local fixture without executing code',
    tasks:[{taskKey:'COPY',title:execute?'Codex NDJSON fixture':'Project copy only',ownerAgentId:'transport-fixture',dependsOn:[],
      acceptance:['source and received SHA-256 agree'],outputArtifacts:names}],expectedArtifacts:names.map(path=>({path,required:true}))};
  context.db.prepare('INSERT INTO requirements VALUES (?,?,?,?)').run('copy-requirement',projectId,'Transport mechanism only; not real AI acceptance',Date.now());
  context.db.prepare("INSERT INTO requirement_versions VALUES ('copy-rv','copy-requirement',1,?,?,'FROZEN',?)")
    .run(sha256(canonicalJson(planSnapshot)),canonicalJson(planSnapshot),Date.now());
  const proposed=context.plans.propose('copy-plan',planSnapshot);
  const planApproval=approve('PLAN',proposed.planVersionId,proposed.contentHash,'PLAN_APPROVAL');
  context.plans.approve(proposed.planVersionId,planApproval);context.plans.activate(proposed.planVersionId);
  context.scheduler.refreshReady(proposed.planVersionId);
  const taskId=context.db.prepare('SELECT id FROM plan_tasks WHERE plan_version_id=?').get(proposed.planVersionId).id;
  const run=context.scheduler.claim(taskId,deployment.nodeId,'copy-only-'+crypto.randomUUID(),expiresAt-Date.now()+60000);
  const grant={operation:execute?'execute':'receive-only',projectId,taskId,runId:run.runId,agentId:'transport-fixture',planVersion:proposed.planVersionId,
    approvalId:crypto.randomUUID(),nodeId:deployment.nodeId,fencingToken:String(run.fencingToken),snapshotSha256:sha256(canonicalJson(manifest)),
    allowedPaths:execute?['events.cjs']:names,network:execute?'approved-only':'deny',budgetCents:0,
    timeoutMs:execute?150000:30000,executable:execute?'multi.codex.ndjson-fixture':'',args:[]};
  approve('WORKER_RUN',run.runId,sha256(canonicalJson(grant)),execute?'EXECUTE_ISOLATED_TASK':'RECEIVE_PROJECT_COPY',grant.approvalId);
  const baseline={manifest,head:gitRun(['rev-parse','HEAD']).trim(),status:gitRun(['status','--porcelain'])};
  fs.writeFileSync(path.join(root,'copy-fixture-baseline.json'),JSON.stringify({scope:'Local transport fixture only; not real AI or OS isolation acceptance',projectId,...baseline},null,2),{flag:'wx'});
  return {grant,files,verifyOriginal:()=>{
    const after=names.map(name=>{const bytes=fs.readFileSync(path.join(project,name));return {path:name,size:bytes.length,sha256:sha256(bytes)};})
      .sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    return canonicalJson(after)===canonicalJson(baseline.manifest) && gitRun(['rev-parse','HEAD']).trim()===baseline.head &&
      gitRun(['status','--porcelain'])===baseline.status;
  }};
}
module.exports={createWorkerCopyFixture};
