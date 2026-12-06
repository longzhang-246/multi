import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { WorkerTaskOffer } from '../core/multi3/worker-task-queue';
import { canonicalJson, sha256 } from '../core/multi3/json-hash';
import { filesUnder, safePath } from '../core/multi3/plugin-resources';
import type { WorkerControlClient } from './control-client';
import { receiveApprovedWorkerTask } from './task-receiver';
import { NodeTaskJournal } from './task-journal';

export function executeFile(file: string, args: string[], options: {cwd?:string;env?:NodeJS.ProcessEnv;timeout?:number;maxBuffer?:number;signal?:AbortSignal;windowsHide?:boolean;shell?:boolean} = {}): Promise<{stdout:string;stderr:string}> {
  return new Promise((resolve,reject)=>{
    const child=spawn(file,args,{cwd:options.cwd,env:options.env,windowsHide:options.windowsHide!==false,shell:options.shell===true,stdio:['ignore','pipe','pipe'],signal:options.signal});
    let stdout='',stderr='',settled=false;const max=options.maxBuffer??65536;
    const fail=(error:any)=>{if(settled)return;settled=true;clearTimeout(timer);reject(error);};
    const finish=(code:number|null,signal:NodeJS.Signals|null)=>{if(settled)return;settled=true;clearTimeout(timer);
      if(code===0)return resolve({stdout,stderr});
      reject(Object.assign(new Error('COMMAND_FAILED'),{code:code===null?1:code,stdout,stderr,signal}));};
    const timer=setTimeout(()=>{try{child.kill();}catch{}fail(Object.assign(new Error('COMMAND_TIMEOUT'),{code:124,stdout,stderr,killed:true}));},Math.max(1,options.timeout??600000));
    child.stdout?.on('data',chunk=>{if(stdout.length<max)stdout+=String(chunk).slice(0,Math.max(0,max-stdout.length));});
    child.stderr?.on('data',chunk=>{if(stderr.length<max)stderr+=String(chunk).slice(0,Math.max(0,max-stderr.length));});
    child.once('error',error=>fail(error));
    child.once('close',(code,signal)=>finish(code,signal));
  });
}
const fixturePaths=['events.cjs','events.test.cjs'];
const prompt='Fix the streaming NDJSON decoder in events.cjs so JSON records and UTF-8 characters spanning chunks are preserved. Edit only events.cjs. Leave tests and all other files unchanged.';
const proxy='http://192.168.247.1:9447';

export function codexFailureArtifact(error: unknown): Buffer {
  const candidate=error as {code?:unknown;signal?:unknown;killed?:unknown;stdout?:unknown;stderr?:unknown;message?:unknown};
  const payload={stage:'CODEX_FIXTURE_FAILED',exitCode:typeof candidate.code==='number'?candidate.code:1,
    signal:candidate.signal==null?null:String(candidate.signal),killed:candidate.killed===true,
    stdout:String(candidate.stdout??'').slice(-1000),stderr:String(candidate.stderr??'').slice(-1000),
    message:String(candidate.message??error).slice(0,1000)};
  return Buffer.from(JSON.stringify(payload),'utf8');
}

export function assertCodexFixtureOffer(offer: WorkerTaskOffer): void {
  const {grant}=offer;
  if (offer.grantHash!==sha256(canonicalJson(grant)) || grant.operation!=='execute' ||
      grant.executable!=='multi.codex.ndjson-fixture' || grant.args.length!==0 || grant.network!=='approved-only' ||
      !Number.isInteger(grant.timeoutMs) || grant.timeoutMs<1000 || grant.timeoutMs>180000 ||
      canonicalJson(grant.allowedPaths)!==canonicalJson(['events.cjs'])) {
    throw new Error('WORKER_CODEX_FIXTURE_SCOPE_DENIED');
  }
}

/** Opt-in VM fixture. No dispatch caller is enabled by this module. */
export async function runApprovedCodexFixture(
  client: WorkerControlClient, offer: WorkerTaskOffer, taskRoot: string, nativeRoot: string, signal?: AbortSignal,
): Promise<string> {
  assertCodexFixtureOffer(offer);
  if (process.platform!=='win32' || process.env.USERNAME?.toLowerCase()!=='multiworkerdev' || !process.env.LOCALAPPDATA) {
    throw new Error('WORKER_CODEX_STANDARD_GUEST_REQUIRED');
  }
  const inspector=safePath(nativeRoot,'worker-inspection.exe');
  const launcher=safePath(nativeRoot,'auto-runner-launcher.exe');
  const wrapper=safePath(process.env.LOCALAPPDATA,'MultiWorker-Tools/Codex-0.174.0/wrapper/bin/codex.js');
  const {stdout}=await executeFile(inspector,['--require-execution-identity'],{
    windowsHide:true,timeout:10000,maxBuffer:65536,signal,
  });
  if (JSON.parse(stdout)?.executionIdentity?.standardGuestIdentityEligible!==true) {
    throw new Error('WORKER_CODEX_STANDARD_GUEST_REQUIRED');
  }

  const existing=new NodeTaskJournal(taskRoot,offer);
  if (existing.phase==='FINISHED') return existing.returnFinished(client,signal);
  const {directory,journal}=await receiveApprovedWorkerTask(client,offer,taskRoot,signal);
  if (canonicalJson(filesUnder(directory,'',[],true).filter(file=>!file.startsWith('.git/')))!==canonicalJson(fixturePaths)) {
    throw new Error('WORKER_CODEX_FIXTURE_FILES_INVALID');
  }
  const implementation=safePath(directory,fixturePaths[0]);
  const testFile=safePath(directory,fixturePaths[1]);
  const initialHash=sha256(fs.readFileSync(implementation));
  const testHash=sha256(fs.readFileSync(testFile));
  if (sha256(fs.readFileSync(implementation,'utf8').replace(/\r\n/g,'\n'))!=='b8bee95cfc4b6845cb98827b79a412163b3e076d15d44f9321cb08c524e4edb0' ||
      sha256(fs.readFileSync(testFile,'utf8').replace(/\r\n/g,'\n'))!=='c6b2916ec3c5f3c71e4bd4d8cf2f1b4027bd3fe8cacbcc37f28ac6e4f7b6512e') {
    throw new Error('WORKER_CODEX_FIXTURE_CONTENT_INVALID');
  }
  const git=process.env.ProgramFiles + '\\Git\\cmd\\git.exe';
  const gitEnv={...process.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0'};
  execFileSync(git,['init','--template=','--initial-branch=copy-fixture'],{cwd:directory,env:gitEnv,windowsHide:true,shell:false});
  execFileSync(git,['add','--',fixturePaths[0],fixturePaths[1]],{cwd:directory,env:gitEnv,windowsHide:true,shell:false});
  execFileSync(git,['-c','user.name=Multi3 Fixture','-c','user.email=fixture@localhost','-c','commit.gpgSign=false','commit','-qm','baseline'],{cwd:directory,env:gitEnv,windowsHide:true,shell:false});
  const {jobObjectId}=await journal.requestStart(client,signal);
  const deadline=AbortSignal.timeout(offer.grant.timeoutMs);
  const executionSignal=signal?AbortSignal.any([signal,deadline]):deadline;
  const env={...process.env,HTTP_PROXY:proxy,HTTPS_PROXY:proxy,ALL_PROXY:'',
    NO_PROXY:'127.0.0.1,localhost',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'NUL',GIT_TERMINAL_PROMPT:'0'};
  try {
    await executeFile(launcher,['--owner',String(process.pid),'--job',jobObjectId,process.execPath,wrapper,
      'exec','-c','approvals_reviewer="auto_review"','-c','approval_policy="on-request"','--sandbox','workspace-write','--cd',directory,prompt],{
      cwd:directory,env,windowsHide:true,timeout:offer.grant.timeoutMs,maxBuffer:512*1024,signal:executionSignal,
    });
    if (canonicalJson(filesUnder(directory,'',[],true).filter(file=>!file.startsWith('.git/')))!==canonicalJson(fixturePaths) ||
        sha256(fs.readFileSync(safePath(directory,fixturePaths[1])))!==testHash) {
      throw new Error('WORKER_CODEX_FIXTURE_UNAPPROVED_CHANGE');
    }
    const changed=fs.readFileSync(safePath(directory,fixturePaths[0]));
    if (!changed.length || changed.length>16384 || sha256(changed)===initialHash) {
      throw new Error('WORKER_CODEX_FIXTURE_OUTPUT_INVALID');
    }
    const testJob='Local\\Multi3Runner-'+crypto.randomUUID().replaceAll('-','');
    await executeFile(launcher,['--owner',String(process.pid),'--job',testJob,process.execPath,'--test','events.test.cjs'],{
      cwd:directory,windowsHide:true,timeout:10000,maxBuffer:65536,signal:executionSignal,
    });
    journal.recordFinished(0,changed);
  } catch (error) {
    if (journal.phase!=='STARTING') throw error;
    journal.recordFinished(1,codexFailureArtifact(error));
  }
  return journal.returnFinished(client,signal);
}
