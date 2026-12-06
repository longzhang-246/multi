'use strict';
// Manual guest entry point. This probe never reads or copies Codex authentication files.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

function inspectEvents(raw) {
  const events = raw.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
  const commands = events.filter(event => event.type === 'item.completed' && event.item?.type === 'command_execution').map(event => event.item);
  return { events, commands, failed: events.some(event => ['error','turn.failed','item.failed'].includes(event.type)) ||
    commands.some(item => item.exit_code !== 0 || item.status !== 'completed') };
}

function buildProbeArguments(wrapper, model, threadId) {
  const args=[wrapper,'exec','--model',model,
    '--config','approval_policy="on-request"',
    '--config','approvals_reviewer="auto_review"',
    '--json','--sandbox','workspace-write'];
  if(threadId) args.push('resume',threadId);
  args.push('-');
  return args;
}

async function main() {
  if (process.platform !== 'win32') throw new Error('WINDOWS_GUEST_REQUIRED');
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname,'probe-manifest.json'),'utf8'));
  const launcher = path.join(__dirname,'auto-runner-launcher.exe');
  if (crypto.createHash('sha256').update(fs.readFileSync(launcher)).digest('hex') !== manifest.launcherSha256) {
    throw new Error('LAUNCHER_HASH_MISMATCH');
  }
  const root = path.join(process.env.LOCALAPPDATA,'MultiWorker-Verification',crypto.randomUUID());
  const repo = path.join(root,'project');
  fs.mkdirSync(repo,{recursive:true});
  const report = { status:'IN_PROGRESS',scope:'Temporary guest CLI probe; Multi3 Worker integration remains unverified',
    sourceHead:manifest.sourceHead,requestedModel:'gpt-6.1-sol',actualModel:'UNPROVEN',
    requestedApprovalPolicy:'on-request',requestedApprovalsReviewer:'auto_review',
    cost:'UNAVAILABLE',startedAt:new Date().toISOString(),root,rounds:[] };
  const save = () => fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2));
  save();
  async function run(label,file,args,input='',timeoutMs=30000) {
    const stdoutFile=path.join(root,label+'.stdout.log');
    const stderrFile=path.join(root,label+'.stderr.log');
    const out=fs.openSync(stdoutFile,'wx'),err=fs.openSync(stderrFile,'wx');
    const job='Local\\Multi3Runner-'+crypto.randomUUID().replaceAll('-','');
    const startedAt=new Date().toISOString();
    let timedOut=false;
    const child=spawn(launcher,['--owner',String(process.pid),'--job',job,file,...args],{
      cwd:repo,stdio:['pipe',out,err],shell:false,windowsHide:true,
      env:{...process.env,PATH:[
        path.join(process.env.ProgramFiles,'Git','cmd'),path.dirname(process.execPath),process.env.PATH,
      ].join(path.delimiter)},
    });
    fs.closeSync(out);fs.closeSync(err);
    const timer=setTimeout(()=>{timedOut=true;child.kill();},timeoutMs);
    try {
      child.stdin.on('error',()=>{});
      child.stdin.end(input);
      const result=await new Promise((resolve,reject)=>{
        child.once('error',reject);
        child.once('close',(exitCode,signal)=>resolve({exitCode,signal}));
      });
      const metadata={label,file,args,job,pid:child.pid,startedAt,endedAt:new Date().toISOString(),
        ...result,timedOut,stdoutFile,stderrFile};
      fs.writeFileSync(path.join(root,label+'.process.json'),JSON.stringify(metadata,null,2));
      return {...metadata,stdout:fs.readFileSync(stdoutFile,'utf8'),stderr:fs.readFileSync(stderrFile,'utf8')};
    } finally {clearTimeout(timer);}
  }
  function requireSuccess(result) {
    if(result.timedOut || result.exitCode!==0) throw new Error(result.label+'_FAILED: '+result.stderr.slice(-2000));
  }
  try {
    const windows=await run('guest-system',path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-Command',"(Get-CimInstance Win32_ComputerSystem | Select-Object Manufacturer,Model) | ConvertTo-Json -Compress"]);
    requireSuccess(windows);
    const computer=JSON.parse(windows.stdout);
    if(computer.Manufacturer!=='Microsoft Corporation' || computer.Model!=='Virtual Machine') throw new Error('HYPERV_GUEST_REQUIRED');
    const git=path.join(process.env.ProgramFiles,'Git','cmd','git.exe');
    for(const [label,args] of [
      ['git-init',['init','--initial-branch=verification']],
      ['git-config-name',['config','user.name','Multi Worker Probe']],
      ['git-config-email',['config','user.email','probe@local.invalid']],
    ]) requireSuccess(await run(label,git,args));
    fs.writeFileSync(path.join(repo,'README.md'),'Temporary CLI execution probe.\n');
    requireSuccess(await run('git-add',git,['add','README.md']));
    requireSuccess(await run('git-commit',git,['commit','-m','probe baseline']));
    const head=await run('git-head',git,['rev-parse','HEAD']);requireSuccess(head);
    report.startHead=head.stdout.trim();
    const wrapper=path.join(process.env.LOCALAPPDATA,'MultiWorker-Tools','Codex-0.174.0','wrapper','bin','codex.js');
    const version=await run('codex-version',process.execPath,[wrapper,'--version']);requireSuccess(version);
    report.codexVersion=version.stdout.trim();
    const login=await run('codex-login-status',process.execPath,[wrapper,'login','status']);requireSuccess(login);
    const nonce=crypto.randomBytes(12).toString('hex');
    for(let round=1;round<=2;round++) {
      const file='proof-'+round+'.txt';
      const content='MULTI_WORKER_'+nonce+'_'+round;
      const marker='MULTI_WORKER_COMMAND_'+nonce+'_'+round;
      const prompt=[
        'Perform this execution probe only inside the current temporary Git repository.',
        'Use real command tools. Do not access credentials or change system settings.',
        'Use normal sandboxed permissions. If review denies an action or sandbox execution is unavailable, stop and report it. Do not request escalated permissions or change approval/sandbox settings.',
        'Run git rev-parse HEAD.',
        'Run node -e "console.log(\''+marker+'\')".',
        'Create '+file+' containing exactly these UTF-8 bytes, with no BOM or newline: '+content,
        'Then use a real command to read '+file+' and print its SHA-256.',
        'Leave README.md and Git history unchanged. Do not make commits.',
      ].join('\n');
      fs.writeFileSync(path.join(root,'round-'+round+'.prompt.txt'),prompt);
      const args=buildProbeArguments(wrapper,report.requestedModel,round===2?report.threadId:undefined);
      const result=await run('codex-round-'+round,process.execPath,args,prompt,300000);
      const roundReport={round,file,outerExitCode:result.exitCode,timedOut:result.timedOut,
        usage:null,commandCount:0,threadId:null};
      report.rounds.push(roundReport);
      save();
      requireSuccess(result);
      const observed=inspectEvents(result.stdout);
      roundReport.commandCount=observed.commands.length;
      roundReport.commands=observed.commands.map(item=>({status:item.status,exitCode:item.exit_code}));
      roundReport.eventTypes=[...new Set(observed.events.map(event=>event.type))];
      roundReport.usage=observed.events.find(event=>event.type==='turn.completed')?.usage||null;
      const started=observed.events.find(event=>event.type==='thread.started');
      if(round===1) {
        if(!started?.thread_id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(started.thread_id)) throw new Error('THREAD_ID_MISSING');
        report.threadId=started.thread_id;
      } else if(started?.thread_id && started.thread_id!==report.threadId) throw new Error('RESUMED_THREAD_MISMATCH');
      roundReport.threadId=report.threadId;
      save();
      const completed=observed.events.find(event=>event.type==='turn.completed');
      if(observed.failed || !completed || !observed.commands.length) throw new Error('COMMAND_EXECUTION_NOT_PROVEN');
      const output=observed.commands.map(item=>item.aggregated_output||'').join('\n');
      if(!output.includes(marker) || !output.includes(report.startHead)) throw new Error('REAL_COMMAND_OUTPUT_MISSING');
      const bytes=fs.readFileSync(path.join(repo,file));
      const hash=crypto.createHash('sha256').update(bytes).digest('hex');
      if(bytes.toString('utf8')!==content || !output.toLowerCase().includes(hash)) throw new Error('FILE_PROOF_MISMATCH');
      roundReport.sha256=hash;
      save();
    }
    const finalHead=await run('final-head',git,['rev-parse','HEAD']);requireSuccess(finalHead);
    if(finalHead.stdout.trim()!==report.startHead ||
       fs.readFileSync(path.join(repo,'README.md'),'utf8')!=='Temporary CLI execution probe.\n') throw new Error('PROBE_BASELINE_CHANGED');
    report.status='PASS';
  } catch(error) {
    report.status='FAIL';
    report.error=error.message;
    process.exitCode=1;
  } finally {
    report.endedAt=new Date().toISOString();save();
    console.log(JSON.stringify(report,null,2));
    console.log('Evidence directory: '+root);
  }
}

module.exports={inspectEvents,buildProbeArguments};
if(require.main===module) main().catch(error=>{console.error(error.message);process.exitCode=1;});
