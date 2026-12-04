import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { nodeProcessStart } from './process-lock';

export interface ObservedNodeExit {
  receiptId:string;
  observerPid:number;
  childPid:number|null;
  childStartFileTime:string|null;
  startedAt:string;
  endedAt:string;
  exitCode:number|null;
  signal:string|null;
  processCloseObserved:boolean;
  authorizationDenialObserved:boolean;
  launchError:string|null;
  jobObjectId:string;
  jobClosedAndEmpty:boolean;
  nodePid:number|null;
  nodeExitVerified:boolean;
  nodeStartFileTime:string|null;
  packageManifestSha256:string|null;
  sourceHead:string|null;
  stdoutSha256:string;
  stderrSha256:string;
  receiptDirectory:string;
}

/** Parent-side OS process observation; never treats closing a console window as an exit receipt. */
export async function observeNodeAgent(configurationFile:string, signal?:AbortSignal):Promise<ObservedNodeExit> {
  const configuration=path.resolve(configurationFile);
  const parent=path.dirname(configuration);
  if (fs.lstatSync(parent).isSymbolicLink() || fs.realpathSync.native(parent).toLowerCase()!==parent.toLowerCase()) {
    throw new Error('NODE_OBSERVER_DIRECTORY_INVALID');
  }
  const runs=path.join(parent,'node-process-receipts');
  fs.mkdirSync(runs,{recursive:true});
  if (fs.lstatSync(runs).isSymbolicLink() || fs.realpathSync.native(runs).toLowerCase()!==runs.toLowerCase()) {
    throw new Error('NODE_OBSERVER_DIRECTORY_INVALID');
  }
  const receiptId=crypto.randomUUID();
  const receiptDirectory=path.join(runs,receiptId);fs.mkdirSync(receiptDirectory);
  let packageManifestSha256:string|null=null,sourceHead:string|null=null;
  const manifestFile=path.join(parent,'package-manifest.json');
  if(fs.existsSync(manifestFile)) {
    const bytes=fs.readFileSync(manifestFile);
    const manifest=JSON.parse(bytes.toString('utf8'));
    packageManifestSha256=crypto.createHash('sha256').update(bytes).digest('hex');
    sourceHead=typeof manifest.sourceHead==='string' ? manifest.sourceHead : null;
  }
  const stdoutFile=path.join(receiptDirectory,'stdout.jsonl');
  const stderrFile=path.join(receiptDirectory,'stderr.log');
  const out=fs.openSync(stdoutFile,'wx'),err=fs.openSync(stderrFile,'wx');
  const startedAt=new Date().toISOString();
  const nodeId=JSON.parse(fs.readFileSync(configuration,'utf8')).nodeId;
  const launcher=path.resolve(__dirname,'../../native/auto-runner-launcher.exe');
  const jobObjectId='Local\\Multi3Runner-'+crypto.randomUUID().replaceAll('-','');
  let launchError:string|null=null;
  let childStartFileTime:string|null=null;
  let spawned=false;
  const child=spawn(launcher,['--owner',String(process.pid),'--job',jobObjectId,
    process.execPath,path.join(__dirname,'node-agent.js'),configuration],{
    cwd:parent,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],
  });
  const abort=()=>child.kill();
  signal?.addEventListener('abort',abort,{once:true});
  try {
    const closed=new Promise<{exitCode:number|null;signal:NodeJS.Signals|null}>((resolve)=>{
      child.once('spawn',()=>{
        spawned=true;
        childStartFileTime=nodeProcessStart(child.pid!) ?? null;
        fs.writeFileSync(path.join(receiptDirectory,'started.json'),JSON.stringify({observerPid:process.pid,
          childPid:child.pid,childStartFileTime,startedAt},null,2),{flag:'wx'});
      });
      child.once('error',error=>{launchError=error.message;});
      child.once('close',(exitCode,signal)=>resolve({exitCode,signal}));
    });
    child.stdout.on('data',(bytes:Buffer)=>{fs.writeFileSync(out,bytes);process.stdout.write(bytes);});
    child.stderr.on('data',(bytes:Buffer)=>{fs.writeFileSync(err,bytes);process.stderr.write(bytes);});
    if(signal?.aborted)abort();
    const result=await closed;
    fs.fsyncSync(out);fs.fsyncSync(err);
    const stdout=fs.readFileSync(stdoutFile);
    const stderr=fs.readFileSync(stderrFile);
    const events=stdout.toString('utf8').split(/\r?\n/).filter(Boolean).flatMap(line=>{
      try{return [JSON.parse(line)];}catch{return [];}
    });
    const started=events.find(event=>event.state==='STARTING'&&event.nodeId===nodeId);
    const nodePid=Number.isSafeInteger(started?.pid)&&started.pid>0 ? started.pid : null;
    const nodeAfter=nodePid ? nodeProcessStart(nodePid) : undefined;
    const probe=spawnSync(launcher,['--probe-job',jobObjectId],{windowsHide:true,shell:false,encoding:'utf8',timeout:5000});
    const jobClosedAndEmpty=probe.status===0;
    const nodeExitVerified=jobClosedAndEmpty && nodePid!==null && typeof started?.processStartFileTime==='string' &&
      nodeAfter!==undefined && (nodeAfter===null || nodeAfter!==started.processStartFileTime);
    const receipt:ObservedNodeExit={receiptId,observerPid:process.pid,childPid:child.pid??null,childStartFileTime,
      startedAt,endedAt:new Date().toISOString(),...result,processCloseObserved:spawned&&!launchError,
      authorizationDenialObserved:events.some(event=>event.state==='AUTHORIZATION_DENIED'&&event.nodeId===nodeId),launchError,
      jobObjectId,jobClosedAndEmpty,nodePid,nodeExitVerified,
      nodeStartFileTime:started?.processStartFileTime??null,packageManifestSha256,sourceHead,
      stdoutSha256:crypto.createHash('sha256').update(stdout).digest('hex'),
      stderrSha256:crypto.createHash('sha256').update(stderr).digest('hex'),receiptDirectory};
    const fd=fs.openSync(path.join(receiptDirectory,'closed.json'),'wx');
    try{fs.writeFileSync(fd,JSON.stringify(receipt,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    console.log('Node process receipt: '+path.join(receiptDirectory,'closed.json'));
    return receipt;
  } finally {
    signal?.removeEventListener('abort',abort);
    fs.closeSync(out);fs.closeSync(err);
  }
}

if(require.main===module) {
  if(!process.argv[2]) {console.error('Node configuration file required');process.exitCode=2;}
  else {
    const controller=new AbortController();
    process.once('SIGINT',()=>controller.abort());process.once('SIGTERM',()=>controller.abort());
    observeNodeAgent(process.argv[2],controller.signal).then(receipt=>{
      process.exitCode=receipt.processCloseObserved && receipt.jobClosedAndEmpty && receipt.exitCode===0 ? 0 : 1;
    }).catch(error=>{console.error(error.message);process.exitCode=1;});
  }
}
