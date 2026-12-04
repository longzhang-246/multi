import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { filesUnder, nativeLauncher, safePath } from './plugin-resources';
import { canonicalJson, sha256 } from './db';

import { TEST_PRELOAD_SOURCE } from './plugin-test-preload';

type Status = 'PASS' | 'FAIL' | 'TIMEOUT' | 'UNKNOWN';
type AssertionReceipt = { valid: boolean; reason?: string; payload?: { runId: string; tests: number; started: number; completed: number; treeClosed: number; assertions: number; exitCode: number; at: number }; mac?: string };
function readAssertionReceipt(stderr: Buffer, key: string): AssertionReceipt {
  const lines = stderr.toString('utf8').split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (!line.startsWith('M3_ASSERT_RECEIPT ')) continue;
    try {
      const parsed = JSON.parse(Buffer.from(line.slice('M3_ASSERT_RECEIPT '.length), 'base64').toString('utf8'));
      const payload = parsed.payload;
      const expected = crypto.createHmac('sha256', Buffer.from(key, 'hex')).update(JSON.stringify(payload)).digest('hex');
      const left = Buffer.from(String(parsed.mac || ''), 'hex'); const right = Buffer.from(expected, 'hex');
      if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return { valid: false, reason: 'TEST_RECEIPT_BAD_MAC' };
      return { valid: true, payload, mac: parsed.mac };
    } catch { return { valid: false, reason: 'TEST_RECEIPT_MALFORMED' }; }
  }
  return { valid: false, reason: 'TEST_RECEIPT_MISSING' };
}

function copyTree(source: string, dest: string, skips: string[]) {
  let size = 0, count = 0;
  function walk(relative: string) {
    const dir = relative ? safePath(source,relative) : source;
    for (const entry of fs.readdirSync(dir,{ withFileTypes:true })) {
      if (['.git',...skips].includes(entry.name)) continue;
      const rel = path.posix.join(relative,entry.name);
      const file = safePath(source,rel), target = path.join(dest,rel);
      if (++count > 50000) throw new Error('TEST_SNAPSHOT_FILE_LIMIT');
      if (entry.isDirectory()) { fs.mkdirSync(target); walk(rel); }
      else {
        size += fs.statSync(file).size;
        if (size > 256*1024*1024) throw new Error('TEST_SNAPSHOT_SIZE_LIMIT');
        fs.copyFileSync(file,target,fs.constants.COPYFILE_EXCL);
      }
    }
  }
  fs.mkdirSync(dest); walk('');
}

async function launch(stage:string, folder:string, args:string[], isTest:boolean, signal:AbortSignal, deadline:number, onWorkerPid?: (pid:number)=>void) {
  fs.mkdirSync(folder);
  const receipt = path.join(folder,'process.json');
  const stdout=path.join(folder,'stdout.raw'), stderr=path.join(folder,'stderr.raw');
  const out=fs.openSync(stdout,'wx'), err=fs.openSync(stderr,'wx');
  const startedAt=Date.now(), command=[path.join(stage,'node.exe'),...args];
  let timedOut=false, helperExit:number|null=null, problem='';
  const env:NodeJS.ProcessEnv={};
  for (const k of ['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','ProgramData','SystemDrive','ProgramFiles','PUBLIC','ALLUSERSPROFILE','USERNAME','USERDOMAIN']) env[k]=process.env[k];
  const testKey=isTest?crypto.randomBytes(32).toString('hex'):'';
  let launchArgs: string[]=args;
  if(isTest){const preload=path.join(stage,'plugin-test-preload.cjs');fs.writeFileSync(preload,TEST_PRELOAD_SOURCE);env.M3_TEST_KEY=testKey;env.M3_TEST_RUN_ID=path.basename(folder);launchArgs=['--require',preload,...args];}
  const cancel=()=>{ if(!fs.existsSync(receipt+'.cancel')) fs.writeFileSync(receipt+'.cancel','cancel'); };
  try {
    if(Date.now()>=deadline) {
      timedOut=true;
      problem='TEST_DEADLINE_EXPIRED_BEFORE_SPAWN';
    } else {
    const child=spawn(nativeLauncher,[stage,receipt,'1',...launchArgs],{stdio:['ignore',out,err],env,windowsHide:true,shell:false});
    if(isTest && child.pid) onWorkerPid?.(child.pid);
    const timer=setInterval(()=>{
      if(Date.now()>=deadline) {timedOut=true;cancel();}
      if(signal.aborted) cancel();
      if(fs.statSync(stdout).size+fs.statSync(stderr).size>32*1024*1024) {problem='TEST_LOG_SIZE_LIMIT';cancel();}
      if(fs.existsSync(receipt+'.cancel') && Date.now()-fs.statSync(receipt+'.cancel').mtimeMs>5000) child.kill();
    },50);
    try { helperExit=await new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
      // The close callback may run before a due interval tick. Enforce the same deadline here as well.
      if(Date.now()>=deadline)timedOut=true;
    }
    finally { clearInterval(timer); }
    }
  } finally {fs.closeSync(out);fs.closeSync(err);}
  const sandbox=fs.existsSync(receipt)?JSON.parse(fs.readFileSync(receipt,'utf8')):null;
  const exitCode:number|null=sandbox?.exitCode??null;
  const output=fs.readFileSync(stdout);
  const stderrOutput=fs.readFileSync(stderr);
  const assertionReceipt=isTest?readAssertionReceipt(stderrOutput,testKey):null;
  const assertionReceiptMatches=Boolean(assertionReceipt?.valid && assertionReceipt.payload && assertionReceipt.payload.runId===path.basename(folder) && assertionReceipt.payload.exitCode===exitCode && assertionReceipt.payload.tests>0 && assertionReceipt.payload.started===assertionReceipt.payload.tests && assertionReceipt.payload.completed===assertionReceipt.payload.tests && assertionReceipt.payload.treeClosed===1 && assertionReceipt.payload.assertions>0);
  const counts=isTest
    ? {passed: assertionReceiptMatches && exitCode===0 ? assertionReceipt!.payload!.tests : 0, failed: assertionReceiptMatches && exitCode!==0 ? 1 : 0, skipped:0, valid: assertionReceiptMatches}
    : {passed:0,failed:0,skipped:0,valid:true};
  let status:Status='UNKNOWN';
  if(timedOut) status='TIMEOUT';
  else if(exitCode!==null && helperExit===exitCode && !problem && !signal.aborted) {
    if(isTest && !assertionReceiptMatches) status='UNKNOWN';
    else if(exitCode!==0 || counts.failed) status='FAIL';
    else if(counts.valid) status='PASS';
  }
  if(isTest && !assertionReceiptMatches) problem ||= assertionReceipt?.reason || 'TEST_RECEIPT_INVALID';
  const result={status, evidenceSource:isTest?'SIGNED_ASSERTION_RECEIPT':'COMPILER_EXIT_CODE',command,startedAt,endedAt:Date.now(),exitCode,helperExit,sandbox,...counts,problem,receipt,
    stdoutSha256:sha256(output),stderrSha256:sha256(stderrOutput)};
  fs.writeFileSync(path.join(folder,'result.json'),JSON.stringify(result,null,2),{flag:'wx'});
  return result;
}
export function verifyTestEvidence(folder: string, expected: Awaited<ReturnType<typeof runTests>>) {
  const read = (file: string) => fs.readFileSync(file);
  const report = JSON.parse(read(path.join(folder, 'report.json')).toString('utf8'));
  if (canonicalJson(report) !== canonicalJson(expected)) throw new Error('PLUGIN_REPORT_INTEGRITY');
  for (const [index, step] of expected.steps.entries()) {
    const dir = path.join(folder, String(index + 1));
    const saved = JSON.parse(read(path.join(dir, 'result.json')).toString('utf8'));
    if (canonicalJson(saved) !== canonicalJson(step) ||
        sha256(read(path.join(dir, 'stdout.raw'))) !== step.stdoutSha256 ||
        sha256(read(path.join(dir, 'stderr.raw'))) !== step.stderrSha256) {
      throw new Error('PLUGIN_EVIDENCE_INTEGRITY');
    }
    if (step.sandbox !== null) {
      const receipt = JSON.parse(read(path.join(dir, 'process.json')).toString('utf8'));
      if (canonicalJson(receipt) !== canonicalJson(step.sandbox)) throw new Error('PLUGIN_RECEIPT_INTEGRITY');
    }
  }
}

export async function runTests(root:string,logs:string,q:any,signal:AbortSignal,onWorkerPid?:(pid:number)=>void) {
  const timeout=q.timeoutMs??60000;
  if(!Number.isInteger(timeout)||timeout<100||timeout>300000) throw new Error('TEST_TIMEOUT_RANGE');
  fs.mkdirSync(logs);
  const stage=path.join(os.tmpdir(),'m3-sandbox-'+crypto.randomUUID().replace(/-/g,''));
  fs.mkdirSync(stage);
  const startedAt=Date.now(), steps:Awaited<ReturnType<typeof launch>>[]=[];
  let problem='';
  try {
    if(process.platform!=='win32') throw new Error('WINDOWS_SANDBOX_REQUIRED');
    const project=path.join(stage,'project');
    copyTree(root,project,['.m3-cache']);
    fs.copyFileSync(process.execPath,path.join(stage,'node.exe'));
    let files:string[]=[];
    if(q.op==='compile') {
      copyTree(path.join(path.dirname(require.resolve('typescript/package.json')),'lib'),path.join(stage,'compiler'),[]);
      files=['../compiler/tsc.js'];
    } else if(q.op==='file') {
      const file=safePath(project,q.path);
      if(!fs.statSync(file).isFile()||!/\.(?:[mc]?js)$/i.test(file)) throw new Error('TEST_FILE_INVALID');
      files=[q.path];
    } else {
      const integration=(f:string)=>/(?:^|[./_-])integration(?:[./_-]|$)/i.test(f);
      files=filesUnder(project,'',['node_modules']).filter(f=>/(?:^|\/)(?:test-[^/]+|[^/]+\.(?:test|spec))\.(?:[mc]?js)$/.test(f));
      if(q.op==='unit') files=files.filter(f=>!integration(f));
      if(q.op==='integration') files=files.filter(integration);
    }
    if(!files.length) throw new Error('NO_TEST_FILES');
    const deadline=startedAt+timeout;
    for(const file of files) {
      if(signal.aborted) throw new Error('PLUGIN_CANCELLED');
      const args=['--preserve-symlinks','--preserve-symlinks-main',q.op==='compile'?file:'./'+file];
      if(q.op==='compile') args.push('--noEmit','--pretty','false','--project','tsconfig.json');
      const step=await launch(stage,path.join(logs,String(steps.length+1)),args,q.op!=='compile',signal,deadline,onWorkerPid);
      steps.push(step);
      if(step.status==='TIMEOUT') break;
    }
  } catch(e) {problem=(e as Error).message;}
  finally {
    if(path.dirname(stage)===os.tmpdir() && /^m3-sandbox-[0-9a-f]{32}$/.test(path.basename(stage))) try { fs.rmSync(stage,{recursive:true,force:true,maxRetries:10,retryDelay:100}); }
      catch(error) { problem ||= 'SANDBOX_CLEANUP_PENDING: '+(error as Error).message; }
  }
  let status:Status='PASS';
  if(steps.some(s=>s.status==='TIMEOUT')) status='TIMEOUT';
  else if(steps.some(s=>s.status==='FAIL')) status='FAIL';
  else if(problem||signal.aborted||!steps.length||steps.some(s=>s.status==='UNKNOWN')) status='UNKNOWN';
  const passed=steps.reduce((n,s)=>n+s.passed,0),failed=steps.reduce((n,s)=>n+s.failed,0),skipped=steps.reduce((n,s)=>n+s.skipped,0);
  const report={status,steps,startedAt,endedAt:Date.now(),passed,failed,skipped,total:passed+failed+skipped,problem};
  fs.writeFileSync(path.join(logs,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
  return report;
}
