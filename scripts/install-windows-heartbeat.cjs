'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');

function verifyFile(root,file) {
  const target=path.join(root,file.path);
  const stat=fs.lstatSync(target);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||
     fs.realpathSync.native(target).toLowerCase()!==target.toLowerCase()||
     crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex')!==file.sha256) throw new Error('PACKAGE_HASH_MISMATCH');
}

async function main() {
  if(process.platform!=='win32') throw new Error('WINDOWS_GUEST_REQUIRED');
  const powershell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const system=JSON.parse(execFileSync(powershell,['-NoProfile','-Command',
    '(Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model) | ConvertTo-Json -Compress'],
    {encoding:'utf8',windowsHide:true,shell:false}));
  if(system.Manufacturer!=='Microsoft Corporation'||system.Model!=='Virtual Machine') throw new Error('HYPERV_GUEST_REQUIRED');
  const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'package-manifest.json'),'utf8'));
  const modes=new Map([
    ['CODEX_NDJSON_FIXTURE_ONLY; OS isolation UNPROVEN',{message:'Dedicated Codex NDJSON fixture only.',receiveTasks:true,codexFixture:true}],
    ['HEARTBEAT_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN',{message:'Heartbeat only.'}],
    ['PROJECT_COPY_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN',{message:'Approved project copies may be received.',receiveTasks:true}],
    ['ENVIRONMENT_INSPECTION_ONLY; taskExecutionEnabled=false; OS isolation UNPROVEN',{message:'Read-only environment inspection.',inspect:true}],
  ]);
  const mode=modes.get(manifest.scope);
  if(!mode) throw new Error('PACKAGE_SCOPE_INVALID');
  if(!/^[a-zA-Z0-9._-]{1,80}$/.test(manifest.nodeId)) throw new Error('NODE_ID_INVALID');
  const seen=new Set();
  for(const file of manifest.files) {
    if(typeof file.path!=='string'||!/^[-a-zA-Z0-9._/]+$/.test(file.path)||
       file.path.split('/').some(part=>!part||part==='.'||part==='..')||seen.has(file.path.toLowerCase())) {
      throw new Error('PACKAGE_PATH_INVALID');
    }
    seen.add(file.path.toLowerCase());
    verifyFile(__dirname,file);
  }
  for(const required of ['private-directory-helper.exe','native/auto-runner-launcher.exe','app/worker/node-agent.js',
    'app/worker/process-lock.js','app/worker/observed-agent.js','node-configuration.json','node.pem','node.key','ca.pem']) {
    if(!seen.has(required))throw new Error('PACKAGE_REQUIRED_FILE_MISSING');
  }
  if((mode.inspect || mode.codexFixture) && !seen.has('native/worker-inspection.exe'))throw new Error('PACKAGE_REQUIRED_FILE_MISSING');
  const configuration=JSON.parse(fs.readFileSync(path.join(__dirname,'node-configuration.json'),'utf8'));
  if(configuration?.nodeId!==manifest.nodeId || (configuration.runCodexFixture===true)!==(mode.codexFixture===true) ||
     (configuration.receiveTasks===true)!==(mode.receiveTasks===true)) {
    throw new Error('PACKAGE_CONFIGURATION_SCOPE_MISMATCH');
  }
  const root=path.join(process.env.LOCALAPPDATA,'MultiWorker-Deployments',manifest.nodeId);
  const installed=fs.existsSync(root);
  fs.mkdirSync(path.dirname(root),{recursive:true});
  execFileSync(path.join(__dirname,'private-directory-helper.exe'),['--private-dir',root],{windowsHide:true,shell:false});
  if(installed) {
    const packageBytes=fs.readFileSync(path.join(__dirname,'package-manifest.json'));
    verifyFile(root,{path:'package-manifest.json',sha256:crypto.createHash('sha256').update(packageBytes).digest('hex')});
    for(const file of manifest.files)verifyFile(root,file);
    console.log('Existing installation verified. Resuming without replacing files.');
  } else {
    for(const file of manifest.files) {
      const target=path.join(root,file.path);fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.copyFileSync(path.join(__dirname,file.path),target,fs.constants.COPYFILE_EXCL);
      verifyFile(root,file);
    }
    fs.copyFileSync(path.join(__dirname,'package-manifest.json'),path.join(root,'package-manifest.json'),fs.constants.COPYFILE_EXCL);
  }
  console.log('Installed node. '+(mode.codexFixture?'':'Task execution is disabled. ')+mode.message);
  console.log('Node logs: '+path.join(process.env.LOCALAPPDATA,'MultiWorker-Node',manifest.nodeId));
  const {WorkerControlClient}=require(path.join(root,'app/worker/control-client.js'));
  const connection=new WorkerControlClient({endpoint:configuration.controllerUrl,
    certificateFingerprint:configuration.controllerFingerprint,
    cert:fs.readFileSync(path.join(root,configuration.certificateFile),'utf8'),
    key:fs.readFileSync(path.join(root,configuration.privateKeyFile),'utf8'),
    ca:fs.readFileSync(path.join(root,configuration.caFile),'utf8')});
  if(mode.inspect) {
    await connection.heartbeat(configuration.nodeId);
    const folder=path.join(root,'environment-'+crypto.randomUUID());fs.mkdirSync(folder);
    const stdout=path.join(folder,'stdout.json'),stderr=path.join(folder,'stderr.log');
    const err=fs.openSync(stderr,'wx');
    const tool=path.join(root,'native/worker-inspection.exe');
    let output,exitCode=0;
    const startedAt=new Date().toISOString();
    try {
      output=execFileSync(path.join(root,'native/auto-runner-launcher.exe'),['--owner',String(process.pid),'--job',
        'Local\\Multi3Runner-'+crypto.randomUUID().replaceAll('-',''),tool,'--inspect'],
        {cwd:root,windowsHide:true,shell:false,timeout:20000,stdio:['ignore','pipe',err]});
    }catch(error){exitCode=typeof error.status==='number'?error.status:null;output=error.stdout||Buffer.alloc(0);}
    finally{fs.closeSync(err);}
    fs.writeFileSync(stdout,output,{flag:'wx'});
    fs.writeFileSync(path.join(folder,'process.json'),JSON.stringify({tool,args:['--inspect'],startedAt,
      endedAt:new Date().toISOString(),exitCode,stdoutSha256:crypto.createHash('sha256').update(output).digest('hex')},null,2),{flag:'wx'});
    if(exitCode!==0)throw new Error('READ_ONLY_ENVIRONMENT_INSPECTION_FAILED');
    const report={sourceHead:manifest.sourceHead,packageManifestSha256:crypto.createHash('sha256')
      .update(fs.readFileSync(path.join(root,'package-manifest.json'))).digest('hex'),
      inspectionToolSha256:manifest.files.find(file=>file.path==='native/worker-inspection.exe').sha256,
      facts:JSON.parse(output.toString('utf8'))};
    await connection.reportEnvironment(configuration.nodeId,report);
    console.log('Controller received Windows API environment observations. No execution was authorized.');
  }
  const {observeNodeAgent}=require(path.join(root,'app/worker/observed-agent.js'));
  const receipt=await observeNodeAgent(path.join(root,'node-configuration.json'));
  if(receipt.nodeExitVerified) {
    try {await connection.reportExit(configuration.nodeId,receipt);console.log('Controller received the process exit receipt.');}
    catch(error) {console.error('Exit receipt delivery failed: '+error.message);}
  }
  console.log('Observed node exit code: '+receipt.exitCode);
  console.log('Node exit independently observed: '+receipt.nodeExitVerified);
  if(receipt.authorizationDenialObserved&&receipt.nodeExitVerified) {
    console.log('Authorization was denied and the node process exited. This is not an overall project acceptance result.');
  }
  if(!receipt.processCloseObserved||!receipt.jobClosedAndEmpty||receipt.exitCode!==0) throw new Error('NODE_STOPPED: see the saved process receipt');
}
if(require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
